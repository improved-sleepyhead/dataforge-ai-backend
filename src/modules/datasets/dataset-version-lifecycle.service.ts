import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import {
  assertDatasetVersionTransition,
  DatasetVersionState,
  DatasetVersionStateTransitionError
} from "./dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"
import type { DatasetVersionDto } from "./dto/dataset-version.dto"
import type { PromoteDatasetVersionDto } from "./dto/promote-dataset-version.dto"
import type { RejectDatasetVersionDto } from "./dto/reject-dataset-version.dto"
import type { SupersedeDatasetVersionDto } from "./dto/supersede-dataset-version.dto"
import { mapDatasetVersionToDto } from "./dataset.mapper"

const DATASET_VERSION_PROMOTED_EVENT = "DATASET_VERSION_PROMOTED"
const DATASET_VERSION_REJECTED_EVENT = "DATASET_VERSION_REJECTED"
const DATASET_VERSION_SUPERSEDED_EVENT = "DATASET_VERSION_SUPERSEDED"
const DATASET_VERSION_ENTITY_TYPE = "DatasetVersion"

const PROMOTION_NEXT_STATE: Readonly<
  Partial<Record<DatasetVersionState, DatasetVersionState>>
> = Object.freeze({
  [DatasetVersionState.REVIEW_REQUIRED]: DatasetVersionState.APPROVED,
  [DatasetVersionState.APPROVED]: DatasetVersionState.TRAINING_READY
})

interface LifecyclePrismaClient {
  $transaction<T>(fn: (tx: LifecyclePrismaClient) => Promise<T>): Promise<T>
  auditEvent: {
    create(args: { data: AuditEventWriteData }): Promise<unknown>
  }
  dataset: {
    findUnique(args: { where: { id: string } }): Promise<DatasetRecord | null>
  }
  datasetVersion: {
    findUnique(args: {
      where: { id: string }
    }): Promise<DatasetVersionRecord | null>
    update(args: {
      data: Partial<DatasetVersionRecord>
      where: { id: string }
    }): Promise<DatasetVersionRecord>
  }
  membership: {
    findMany(args: {
      where: {
        organizationId?: string
        projectId?: null | string
        userId: string
      }
    }): Promise<MembershipRecord[]>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

/**
 * DatasetVersionLifecycleService implements PRD §3.8 promote/reject/supersede.
 *
 * Backend is the only writer of final lifecycle state. Python may suggest a
 * target state through artifact registration, but only this service moves a
 * DatasetVersion to APPROVED, TRAINING_READY, EXPORTED, REJECTED or
 * SUPERSEDED. Each state-changing call:
 *
 *   - resolves project workspace access through ProjectWorkspacePermissionService;
 *   - delegates the gate decision to DatasetWorkflowPermissionService
 *     (canPromoteVersion / canRejectOrSupersedeVersion) which checks
 *     permission, version state and workflow blockers;
 *   - asserts the transition through the dataset-version state machine
 *     (returns DATASET_VERSION_STATE_CONFLICT for invalid transitions, e.g.
 *     RAW -> TRAINING_READY);
 *   - persists the state change atomically with a metadata-only AuditEvent
 *     (DATASET_VERSION_PROMOTED / REJECTED / SUPERSEDED).
 */
@Injectable()
export class DatasetVersionLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly datasetWorkflowPermissions: DatasetWorkflowPermissionService
  ) {}

  async promote(
    versionId: string,
    dto: PromoteDatasetVersionDto,
    currentUser: CurrentUserPayload
  ): Promise<DatasetVersionDto> {
    const { dataset, project, version } = await this.loadScope(versionId)
    const access = await this.resolveProjectAccess(project, currentUser)

    const currentState = version.state as DatasetVersionState
    const nextState = PROMOTION_NEXT_STATE[currentState]
    if (!nextState) {
      throw new ConflictException({
        code: "DATASET_VERSION_STATE_CONFLICT",
        message: `DatasetVersion in ${currentState} cannot be promoted.`
      })
    }

    const decision = this.datasetWorkflowPermissions.canPromoteVersion({
      access,
      context: {
        datasetId: dataset.id,
        organizationId: project.organizationId,
        projectId: project.id,
        validationGatesPassed:
          dto.validationGatesPassed ??
          // Promoting REVIEW_REQUIRED -> APPROVED does not yet require
          // validation gates per PRD §3.8 (validation runs before APPROVED).
          // The workflow gate honours undefined as "unknown" and only blocks
          // when explicitly false; we surface the same semantics here.
          undefined,
        version: {
          createdByUserId: version.createdByUserId,
          state: currentState,
          versionId: version.id
        }
      },
      user: currentUser
    })
    this.datasetWorkflowPermissions.assertAllowed(decision)

    try {
      assertDatasetVersionTransition(currentState, nextState)
    } catch (error) {
      if (error instanceof DatasetVersionStateTransitionError) {
        throw new ConflictException({
          code: error.code,
          message: error.message
        })
      }
      throw error
    }

    return this.db.$transaction(async tx => {
      const updated = await tx.datasetVersion.update({
        data: {
          state: nextState,
          summary: this.mergeSummary(version.summary, {
            promotedAtIso: new Date().toISOString(),
            promotedByUserId: currentUser.id,
            promotedFrom: currentState,
            promotedTo: nextState,
            validationGatesSummary: dto.validationGatesSummary ?? null
          })
        },
        where: { id: version.id }
      })
      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: version.id,
          entityType: DATASET_VERSION_ENTITY_TYPE,
          eventType: DATASET_VERSION_PROMOTED_EVENT,
          metadata: {
            datasetId: dataset.id,
            from: currentState,
            to: nextState,
            validationGatesPassed: dto.validationGatesPassed ?? null
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `DatasetVersion ${version.id} promoted ${currentState} -> ${nextState}`
        }
      })
      return mapDatasetVersionToDto(updated)
    })
  }

  async reject(
    versionId: string,
    dto: RejectDatasetVersionDto,
    currentUser: CurrentUserPayload
  ): Promise<DatasetVersionDto> {
    if (!dto.reason || dto.reason.trim().length === 0) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Rejection reason is required."
      })
    }
    const { dataset, project, version } = await this.loadScope(versionId)
    const access = await this.resolveProjectAccess(project, currentUser)

    const currentState = version.state as DatasetVersionState
    const decision =
      this.datasetWorkflowPermissions.canRejectOrSupersedeVersion({
        access,
        context: {
          datasetId: dataset.id,
          organizationId: project.organizationId,
          projectId: project.id,
          version: {
            createdByUserId: version.createdByUserId,
            state: currentState,
            versionId: version.id
          }
        },
        user: currentUser
      })
    this.datasetWorkflowPermissions.assertAllowed(decision)

    try {
      assertDatasetVersionTransition(currentState, DatasetVersionState.REJECTED)
    } catch (error) {
      if (error instanceof DatasetVersionStateTransitionError) {
        throw new ConflictException({
          code: error.code,
          message: error.message
        })
      }
      throw error
    }

    return this.db.$transaction(async tx => {
      const updated = await tx.datasetVersion.update({
        data: {
          state: DatasetVersionState.REJECTED,
          summary: this.mergeSummary(version.summary, {
            rejectedAtIso: new Date().toISOString(),
            rejectedByUserId: currentUser.id,
            rejectionReason: dto.reason
          })
        },
        where: { id: version.id }
      })
      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: version.id,
          entityType: DATASET_VERSION_ENTITY_TYPE,
          eventType: DATASET_VERSION_REJECTED_EVENT,
          metadata: {
            datasetId: dataset.id,
            from: currentState,
            to: DatasetVersionState.REJECTED
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `DatasetVersion ${version.id} rejected from ${currentState}`
        }
      })
      return mapDatasetVersionToDto(updated)
    })
  }

  async supersede(
    versionId: string,
    dto: SupersedeDatasetVersionDto,
    currentUser: CurrentUserPayload
  ): Promise<DatasetVersionDto> {
    const { dataset, project, version } = await this.loadScope(versionId)
    const access = await this.resolveProjectAccess(project, currentUser)

    const currentState = version.state as DatasetVersionState
    const decision =
      this.datasetWorkflowPermissions.canRejectOrSupersedeVersion({
        access,
        context: {
          datasetId: dataset.id,
          organizationId: project.organizationId,
          projectId: project.id,
          version: {
            createdByUserId: version.createdByUserId,
            state: currentState,
            versionId: version.id
          }
        },
        user: currentUser
      })
    this.datasetWorkflowPermissions.assertAllowed(decision)

    let replacementVersionId: null | string = null
    if (dto.replacementVersionId) {
      const replacement = await this.db.datasetVersion.findUnique({
        where: { id: dto.replacementVersionId }
      })
      if (!replacement) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: "Replacement DatasetVersion not found."
        })
      }
      if (replacement.datasetId !== dataset.id) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: "Replacement DatasetVersion belongs to a different dataset."
        })
      }
      const replacementState = replacement.state as DatasetVersionState
      if (
        replacementState === DatasetVersionState.REJECTED ||
        replacementState === DatasetVersionState.SUPERSEDED ||
        replacementState === DatasetVersionState.FAILED ||
        replacementState === DatasetVersionState.ARCHIVED
      ) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: `Replacement DatasetVersion is in terminal state ${replacementState}.`
        })
      }
      replacementVersionId = replacement.id
    }

    try {
      assertDatasetVersionTransition(
        currentState,
        DatasetVersionState.SUPERSEDED
      )
    } catch (error) {
      if (error instanceof DatasetVersionStateTransitionError) {
        throw new ConflictException({
          code: error.code,
          message: error.message
        })
      }
      throw error
    }

    return this.db.$transaction(async tx => {
      const updated = await tx.datasetVersion.update({
        data: {
          state: DatasetVersionState.SUPERSEDED,
          summary: this.mergeSummary(version.summary, {
            replacementVersionId,
            supersededAtIso: new Date().toISOString(),
            supersededByUserId: currentUser.id,
            supersedeReason: dto.reason ?? null
          })
        },
        where: { id: version.id }
      })
      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: version.id,
          entityType: DATASET_VERSION_ENTITY_TYPE,
          eventType: DATASET_VERSION_SUPERSEDED_EVENT,
          metadata: {
            datasetId: dataset.id,
            from: currentState,
            replacementVersionId,
            to: DatasetVersionState.SUPERSEDED
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `DatasetVersion ${version.id} superseded from ${currentState}`
        }
      })
      return mapDatasetVersionToDto(updated)
    })
  }

  private async loadScope(versionId: string): Promise<{
    dataset: DatasetRecord
    project: ProjectRecord
    version: DatasetVersionRecord
  }> {
    const version = await this.db.datasetVersion.findUnique({
      where: { id: versionId }
    })
    if (!version) throw new NotFoundException("Dataset version not found")
    const dataset = await this.db.dataset.findUnique({
      where: { id: version.datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")
    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    return { dataset, project, version }
  }

  private async resolveProjectAccess(
    project: ProjectRecord,
    currentUser: CurrentUserPayload
  ) {
    const projectMemberships = await this.db.membership.findMany({
      where: { projectId: project.id, userId: currentUser.id }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    return this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      project.id
    )
  }

  private mergeSummary(
    existing: DatasetVersionRecord["summary"],
    update: Record<string, unknown>
  ): Record<string, unknown> {
    const base =
      existing && typeof existing === "object" && !Array.isArray(existing)
        ? existing
        : {}
    return { ...base, ...update }
  }

  private get db(): LifecyclePrismaClient {
    return this.prisma as unknown as LifecyclePrismaClient
  }
}
