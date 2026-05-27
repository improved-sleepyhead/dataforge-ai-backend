import {
  BadRequestException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  ActionPlanRecordRecord,
  ActionPlanRecordWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { ObjectStorageService } from "../artifacts/object-storage.service"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import {
  ActionPlanPolicyService,
  type DecisionReportRecommendationSet,
  type ResolvedRecommendation
} from "./action-plan-policy.service"
import { ActionPlanStatus } from "./action-plan-state-machine"
import type { ActionPlanDto } from "./dto/action-plan.dto"
import type { PreviewActionPlanRequestDto } from "./dto/preview-action-plan.dto"

const ACTION_PLAN_PREVIEW_AUDIT_EVENT = "ACTION_PLAN_PREVIEWED"
const PREVIEWABLE_VERSION_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.PROFILED,
  DatasetVersionState.REVIEW_REQUIRED
])

const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"
const ACTION_PLAN_ARTIFACT_KIND = "ACTION_PLAN"
const DECISION_REPORT_KIND = "DECISION_REPORT"

interface ActionPlanArtifactRow {
  bucket: string
  contentType: null | string
  datasetId: null | string
  datasetVersionId: null | string
  id: string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  objectKey: string
  organizationId: string
  platformJobId: null | string
  projectId: string
  schemaVersion: null | string
  sha256: null | string
  uri: string
  visibility: string
}

interface ActionPlansPrismaClient {
  $transaction<T>(fn: (tx: ActionPlansPrismaClient) => Promise<T>): Promise<T>
  actionPlanRecord: {
    create(args: {
      data: ActionPlanRecordWriteData
    }): Promise<ActionPlanRecordRecord>
    findUnique(args: {
      where: { id: string }
    }): Promise<ActionPlanRecordRecord | null>
    findMany(args: {
      where: {
        sourceDatasetVersionId: string
        status?: { in: string[] }
      }
    }): Promise<ActionPlanRecordRecord[]>
    update(args: {
      data: Partial<ActionPlanRecordWriteData>
      where: { id: string }
    }): Promise<ActionPlanRecordRecord>
  }
  artifact: {
    create(args: {
      data: Omit<ActionPlanArtifactRow, "id">
    }): Promise<ActionPlanArtifactRow>
    findFirst(args: {
      orderBy?: Record<string, string>
      where: { datasetVersionId: string; kind: string }
    }): Promise<ActionPlanArtifactRow | null>
    findUnique(args: {
      where: { bucket_objectKey: { bucket: string; objectKey: string } }
    }): Promise<ActionPlanArtifactRow | null>
  }
  auditEvent: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>
  }
  dataset: {
    findUnique(args: { where: { id: string } }): Promise<DatasetRecord | null>
  }
  datasetVersion: {
    findUnique(args: {
      where: { id: string }
    }): Promise<DatasetVersionRecord | null>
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
 * ActionPlansService implements the preview flow described in PRD §3.5/§5.8.
 *
 * Key invariants:
 *
 *   - Preview NEVER mutates the source DatasetVersion or any raw artifact.
 *     We only register a new immutable ACTION_PLAN artifact and persist an
 *     ActionPlanRecord row.
 *   - Recommendation/method validation goes through ActionPlanPolicyService.
 *   - configHash is deterministic; later mutations create a new
 *     ActionPlanRecord and supersede earlier DRAFT/REQUIRES_APPROVAL plans
 *     to invalidate stale approvals.
 *   - Dataset workflow permission check (canCreateActionPlan) runs through
 *     DatasetWorkflowPermissionService; missing project access returns 404
 *     so existence of restricted versions does not leak.
 */
@Injectable()
export class ActionPlansService {
  constructor(
    private readonly artifactScopeValidator: ArtifactScopeValidator,
    private readonly objectStorageService: ObjectStorageService,
    private readonly policy: ActionPlanPolicyService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly datasetWorkflowPermissions: DatasetWorkflowPermissionService
  ) {}

  async preview(
    versionId: string,
    dto: PreviewActionPlanRequestDto,
    currentUser: CurrentUserPayload
  ): Promise<ActionPlanDto> {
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

    const access = await this.resolveProjectAccess(project, currentUser)
    const decision = this.datasetWorkflowPermissions.canPreviewActionPlan({
      access,
      context: {
        datasetId: dataset.id,
        organizationId: project.organizationId,
        projectId: project.id,
        version: {
          createdByUserId: version.createdByUserId,
          state: version.state as DatasetVersionState,
          versionId: version.id
        }
      },
      user: currentUser
    })
    this.datasetWorkflowPermissions.assertAllowed(decision)

    if (!PREVIEWABLE_VERSION_STATES.has(version.state as DatasetVersionState)) {
      throw new BadRequestException({
        code: "DATASET_VERSION_STATE_CONFLICT",
        message: `ActionPlan preview is not allowed for state ${version.state}.`
      })
    }

    const decisionReport = await this.db.artifact.findFirst({
      orderBy: { createdAt: "desc" },
      where: {
        datasetVersionId: version.id,
        kind: DECISION_REPORT_KIND
      }
    })
    const recommendationCatalog =
      this.extractRecommendationCatalog(decisionReport)

    const { catalogApprovalRoles, resolved } = this.policy.resolveSelections(
      dto.selectedRecommendationIds,
      dto.methodOverrides,
      recommendationCatalog
    )

    const policyVersion = project.policyVersion ?? DEFAULT_POLICY_VERSION
    const riskProfile = project.riskProfile ?? DEFAULT_RISK_PROFILE
    const approval = this.policy.decideApproval({
      catalogApprovalRoles,
      policyVersion,
      recommendations: resolved,
      riskProfile
    })
    const configHash = this.policy.computeConfigHash({
      policyVersion,
      selections: resolved,
      sourceDatasetVersionId: version.id,
      targetVersionName: dto.targetVersionName
    })

    return this.db.$transaction(async tx => {
      // Supersede any non-terminal previous plan for the same source version.
      const previousPlans = await tx.actionPlanRecord.findMany({
        where: {
          sourceDatasetVersionId: version.id,
          status: {
            in: [
              ActionPlanStatus.DRAFT,
              ActionPlanStatus.REQUIRES_APPROVAL,
              ActionPlanStatus.APPROVED
            ]
          }
        }
      })
      for (const previous of previousPlans) {
        if (previous.configHash !== configHash) {
          await tx.actionPlanRecord.update({
            data: { status: ActionPlanStatus.SUPERSEDED },
            where: { id: previous.id }
          })
        }
      }

      const artifact = await this.registerActionPlanArtifact(tx, {
        configHash,
        dataset,
        project,
        resolved,
        version
      })

      const status = approval.requiresApproval
        ? ActionPlanStatus.REQUIRES_APPROVAL
        : ActionPlanStatus.DRAFT

      const record = await tx.actionPlanRecord.create({
        data: {
          actionPlanArtifactId: artifact.id,
          configHash,
          createdByUserId: currentUser.id,
          datasetId: dataset.id,
          decisionReportArtifactId: decisionReport?.id ?? null,
          methodOverrides: dto.methodOverrides ?? null,
          policyVersion,
          projectId: project.id,
          requiredApproverRole: approval.requiredRole,
          requiresApproval: approval.requiresApproval,
          riskSummary: this.buildRiskSummary(resolved, riskProfile),
          selectedRecommendationIds: resolved.map(r => r.id),
          sourceDatasetVersionId: version.id,
          status,
          targetVersionName: dto.targetVersionName ?? null,
          validationGates: null
        }
      })

      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: record.id,
          entityType: "ActionPlanRecord",
          eventType: ACTION_PLAN_PREVIEW_AUDIT_EVENT,
          metadata: {
            configHash,
            policyVersion,
            recommendationCount: resolved.length,
            requiredApproverRole: approval.requiredRole,
            requiresApproval: approval.requiresApproval,
            riskProfile,
            status
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `ActionPlan preview ${record.id} ${approval.requiresApproval ? "REQUIRES_APPROVAL" : "DRAFT"}`
        }
      })

      return mapToDto(record)
    })
  }

  async getById(
    actionPlanId: string,
    currentUser: CurrentUserPayload
  ): Promise<ActionPlanDto> {
    const plan = await this.db.actionPlanRecord.findUnique({
      where: { id: actionPlanId }
    })
    if (!plan) throw new NotFoundException("ActionPlan not found")

    const project = await this.db.project.findUnique({
      where: { id: plan.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("ActionPlan not found")
    }
    return mapToDto(plan)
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

  private extractRecommendationCatalog(
    decisionReport: ActionPlanArtifactRow | null
  ): DecisionReportRecommendationSet {
    if (!decisionReport || !decisionReport.isImmutable) {
      throw new BadRequestException({
        code: "DECISION_REPORT_REQUIRED",
        message:
          "DatasetVersion has no immutable DECISION_REPORT artifact registered yet."
      })
    }
    const summary = decisionReport.metadata?.summary
    if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
      throw new BadRequestException({
        code: "DECISION_REPORT_REQUIRED",
        message:
          "DECISION_REPORT artifact has no summary metadata to drive ActionPlan preview."
      })
    }
    const candidate = (summary as Record<string, unknown>).recommendations
    if (!Array.isArray(candidate)) {
      throw new BadRequestException({
        code: "DECISION_REPORT_REQUIRED",
        message:
          "DECISION_REPORT summary does not include a recommendations array."
      })
    }
    return {
      recommendations: candidate.filter(
        (entry): entry is Record<string, unknown> =>
          entry !== null && typeof entry === "object"
      ) as never
    }
  }

  private async registerActionPlanArtifact(
    tx: ActionPlansPrismaClient,
    input: {
      configHash: string
      dataset: DatasetRecord
      project: ProjectRecord
      resolved: readonly ResolvedRecommendation[]
      version: DatasetVersionRecord
    }
  ): Promise<ActionPlanArtifactRow> {
    const bucket = this.objectStorageService.getDefaultBucket()
    const prefix = this.artifactScopeValidator.buildVersionScopedPrefix({
      datasetId: input.dataset.id,
      datasetVersionId: input.version.id,
      organizationId: input.project.organizationId,
      projectId: input.project.id
    })
    const objectKey = `${prefix}/action_plans/${input.configHash}.json`
    const uri = `s3://${bucket}/${objectKey}`

    const existing = await tx.artifact.findUnique({
      where: { bucket_objectKey: { bucket, objectKey } }
    })
    if (existing) {
      return existing
    }

    return tx.artifact.create({
      data: {
        bucket,
        contentType: "application/json",
        datasetId: input.dataset.id,
        datasetVersionId: input.version.id,
        isImmutable: true,
        kind: ACTION_PLAN_ARTIFACT_KIND,
        metadata: {
          summary: {
            configHash: input.configHash,
            recommendationCount: input.resolved.length,
            recommendationIds: input.resolved.map(r => r.id)
          }
        },
        objectKey,
        organizationId: input.project.organizationId,
        platformJobId: null,
        projectId: input.project.id,
        schemaVersion: "action_plan.v1",
        sha256: null,
        uri,
        visibility: "RESTRICTED"
      }
    })
  }

  private buildRiskSummary(
    resolved: readonly ResolvedRecommendation[],
    riskProfile: string
  ): Record<string, unknown> {
    const kinds: Record<string, number> = {}
    for (const r of resolved) {
      const key = r.kind ?? "UNKNOWN"
      kinds[key] = (kinds[key] ?? 0) + 1
    }
    return {
      kinds,
      recommendationCount: resolved.length,
      riskProfile
    }
  }

  private get db(): ActionPlansPrismaClient {
    return this.prisma as unknown as ActionPlansPrismaClient
  }
}

function mapToDto(record: ActionPlanRecordRecord): ActionPlanDto {
  return {
    actionPlanArtifactId: record.actionPlanArtifactId,
    approvalRequestId: record.approvalRequestId ?? null,
    configHash: record.configHash,
    createdAt: toIsoString(record.createdAt),
    createdByUserId: record.createdByUserId,
    datasetId: record.datasetId,
    decisionReportArtifactId: record.decisionReportArtifactId ?? null,
    id: record.id,
    policyVersion: record.policyVersion,
    projectId: record.projectId,
    requiredApproverRole: record.requiredApproverRole ?? null,
    requiresApproval: record.requiresApproval,
    riskSummary: record.riskSummary ?? null,
    selectedRecommendationIds: Array.isArray(record.selectedRecommendationIds)
      ? [...record.selectedRecommendationIds]
      : [],
    sourceDatasetVersionId: record.sourceDatasetVersionId,
    status: record.status as ActionPlanStatus,
    targetDatasetVersionId: record.targetDatasetVersionId ?? null,
    targetVersionName: record.targetVersionName ?? null,
    updatedAt: toIsoString(record.updatedAt),
    validationGates: record.validationGates ?? null
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}
