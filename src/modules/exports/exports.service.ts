import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  ExportPackageRecordRecord,
  ExportPackageRecordWriteData,
  MembershipRecord,
  PlatformJobRecord,
  PlatformJobWriteData,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { SignedUrlService } from "../artifacts/signed-url.service"
import type { ArtifactVisibility } from "../artifacts/signed-url.service"
import { ComputeClientService } from "../compute/compute-client.service"
import { ComputeServiceError } from "../compute/compute-errors"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import { JobEventService } from "../jobs/job-event.service"
import { PlatformJobStatus } from "../jobs/job-state-machine"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import type { CreateExportPackageDto } from "./dto/create-export-package.dto"
import type { ExportPackageDto } from "./dto/export-package.dto"
import type { ExportPackageListQueryDto } from "./dto/export-package-list-query.dto"
import type { ExportPackageSignedDownloadUrlDto } from "./dto/export-package-signed-download-url.dto"
import { ExportPackageStatus } from "./export-package-state-machine"
import { ExportPolicyService } from "./export-policy.service"

const EXPORT_JOB_TYPE = "EXPORT_DATASET"
const EXPORT_PACKAGE_CREATED_EVENT = "EXPORT_PACKAGE_CREATED"
const EXPORT_PACKAGE_DOWNLOAD_REQUESTED_EVENT =
  "EXPORT_PACKAGE_DOWNLOAD_REQUESTED"
const EXPORT_PACKAGE_ENTITY_TYPE = "ExportPackageRecord"
const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"

interface ArtifactRow {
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

interface ExportsPrismaClient {
  $transaction<T>(fn: (tx: ExportsPrismaClient) => Promise<T>): Promise<T>
  artifact: {
    findUnique(args: { where: { id: string } }): Promise<ArtifactRow | null>
  }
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
  }
  exportPackageRecord: {
    create(args: {
      data: ExportPackageRecordWriteData
    }): Promise<ExportPackageRecordRecord>
    findFirst(args: {
      where: {
        datasetVersionId: string
        status: { in: string[] }
      }
    }): Promise<ExportPackageRecordRecord | null>
    findMany(args: {
      cursor?: { id: string }
      orderBy?: Record<string, string>
      skip?: number
      take?: number
      where: Record<string, unknown>
    }): Promise<ExportPackageRecordRecord[]>
    findUnique(args: {
      where: { id: string }
    }): Promise<ExportPackageRecordRecord | null>
    update(args: {
      data: Partial<ExportPackageRecordRecord>
      where: { id: string }
    }): Promise<ExportPackageRecordRecord>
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
  platformJob: {
    create(args: { data: PlatformJobWriteData }): Promise<PlatformJobRecord>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<PlatformJobRecord>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

/**
 * ExportsService implements PRD §3.9 / §5.11.
 *
 * Flow on creation:
 *   1. Resolve project access via ProjectWorkspacePermissionService and
 *      DatasetWorkflowPermissionService.canCreateExport (which already
 *      requires `export:create` permission and an export-eligible state).
 *   2. Run ExportPolicyService.evaluate to surface stable EXPORT_BLOCKED /
 *      EXPORT_FORMAT_NOT_ALLOWED reasons through ErrorResponse.
 *   3. Create PlatformJob(jobType=EXPORT_DATASET, status=QUEUED) plus the
 *      ExportPackageRecord(status=CREATED) inside a single Prisma
 *      transaction; write EXPORT_PACKAGE_CREATED audit.
 *   4. Dispatch the signed export request to Python through
 *      ComputeClientService.dispatchExportPackage. On success the job moves
 *      to RUNNING with stage=EXPORT_STARTED. On failure both the package
 *      and the platform job are marked FAILED with the upstream stable
 *      error code.
 *
 * The bridge later promotes ExportPackageRecord CREATED -> READY when the
 * status bridge reports COMPLETED with EXPORT_PACKAGE artifacts (handled in
 * JobBridgeIngestService).
 *
 * Signed download URL endpoint resolves the EXPORT_PACKAGE artifact via the
 * existing SignedUrlService: backend does not invent its own signing path.
 */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name)

  constructor(
    private readonly computeClient: ComputeClientService,
    private readonly configService: ConfigService,
    private readonly exportPolicy: ExportPolicyService,
    private readonly jobEventService: JobEventService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly datasetWorkflowPermissions: DatasetWorkflowPermissionService,
    private readonly signedUrlService: SignedUrlService
  ) {}

  async createForVersion(
    versionId: string,
    dto: CreateExportPackageDto,
    currentUser: CurrentUserPayload
  ): Promise<ExportPackageDto> {
    const { dataset, project, version } = await this.loadScope(versionId)
    const access = await this.resolveProjectAccess(project, currentUser)

    const decision = this.datasetWorkflowPermissions.canCreateExport({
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

    const eligibility = this.exportPolicy.evaluate({
      exportFormat: dto.exportFormat,
      versionState: version.state as DatasetVersionState
    })
    if (!eligibility.allowed) {
      throw new ConflictException({
        code: eligibility.code,
        message: eligibility.reason
      })
    }

    // Dedup against any active EXPORT_DATASET job for the same version.
    const active = await this.db.exportPackageRecord.findFirst({
      where: {
        datasetVersionId: version.id,
        status: {
          in: [ExportPackageStatus.CREATED, ExportPackageStatus.PENDING]
        }
      }
    })
    if (active) {
      return mapToDto(active, true)
    }

    const policyVersion = project.policyVersion ?? DEFAULT_POLICY_VERSION
    const riskProfile = project.riskProfile ?? DEFAULT_RISK_PROFILE

    const { exportRecord, job } = await this.db.$transaction(async tx => {
      const job = await tx.platformJob.create({
        data: {
          datasetId: dataset.id,
          datasetVersionId: version.id,
          jobType: EXPORT_JOB_TYPE,
          organizationId: project.organizationId,
          projectId: project.id,
          requestPayloadSummary: {
            exportFormat: dto.exportFormat,
            policyVersion,
            riskProfile
          },
          requestedByUserId: currentUser.id,
          status: PlatformJobStatus.QUEUED
        }
      })
      const exportRecord = await tx.exportPackageRecord.create({
        data: {
          createdByJobId: job.id,
          createdByUserId: currentUser.id,
          datasetId: dataset.id,
          datasetVersionId: version.id,
          exportFormat: dto.exportFormat,
          metadata: this.redactMetadata(dto.metadata),
          organizationId: project.organizationId,
          policyVersion,
          projectId: project.id,
          riskProfile,
          status: ExportPackageStatus.CREATED
        }
      })
      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: exportRecord.id,
          entityType: EXPORT_PACKAGE_ENTITY_TYPE,
          eventType: EXPORT_PACKAGE_CREATED_EVENT,
          metadata: {
            datasetVersionId: version.id,
            exportFormat: dto.exportFormat,
            jobId: job.id,
            policyVersion,
            riskProfile
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `Export package ${exportRecord.id} requested for version ${version.id}`
        }
      })
      return { exportRecord, job }
    })
    await this.jobEventService.appendInitialQueuedEvent(job.id)

    try {
      const dispatched = await this.computeClient.dispatchExportPackage({
        callbackEndpoint: this.buildCallbackEndpoint(job.id),
        datasetId: dataset.id,
        datasetVersionId: version.id,
        exportFormat: dto.exportFormat,
        organizationId: project.organizationId,
        platformJobId: job.id,
        policyVersion,
        projectId: project.id,
        riskProfile
      })
      await this.jobEventService.append({
        message: "Export dispatched to compute",
        platformJobId: job.id,
        stage: "EXPORT_STARTED",
        status: PlatformJobStatus.RUNNING
      })
      await this.db.platformJob.update({
        data: { computeRunId: dispatched.compute_run_id },
        where: { id: job.id }
      })
      return mapToDto(exportRecord, false)
    } catch (error) {
      const errorCode =
        error instanceof ComputeServiceError ? error.code : "COMPUTE_JOB_FAILED"
      const retryable =
        error instanceof ComputeServiceError ? error.retryable : false
      this.logger.warn(
        `Export dispatch for package ${exportRecord.id} job ${job.id} failed with ${errorCode}`
      )
      await this.jobEventService.append({
        message: "Compute dispatch failed",
        platformJobId: job.id,
        stage: "DISPATCH_FAILED",
        status: PlatformJobStatus.FAILED
      })
      await this.db.platformJob.update({
        data: { errorCode, errorMessage: "Compute dispatch failed", retryable },
        where: { id: job.id }
      })
      await this.db.exportPackageRecord.update({
        data: {
          failureReason: errorCode,
          status: ExportPackageStatus.FAILED
        },
        where: { id: exportRecord.id }
      })
      // Surface the compute error to the caller (same pattern as analyze
      // and apply); the export package row already reflects the failure.
      this.logger.warn(
        `ExportPackage ${exportRecord.id} marked FAILED (${errorCode})`
      )
      throw error
    }
  }

  async listForVersion(
    versionId: string,
    query: ExportPackageListQueryDto,
    currentUser: CurrentUserPayload
  ): Promise<ExportPackageDto[]> {
    const { project, version } = await this.loadScope(versionId)
    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("Dataset version not found")
    }

    const limit = query.limit ?? 50
    const where: Record<string, unknown> = { datasetVersionId: version.id }
    if (query.status) where.status = query.status
    const rows = await this.db.exportPackageRecord.findMany({
      cursor: query.cursor ? { id: query.cursor } : undefined,
      orderBy: { createdAt: "desc" },
      skip: query.cursor ? 1 : 0,
      take: limit,
      where
    })
    return rows.map(row => mapToDto(row, false))
  }

  async getById(
    exportPackageId: string,
    currentUser: CurrentUserPayload
  ): Promise<ExportPackageDto> {
    const exportRecord = await this.db.exportPackageRecord.findUnique({
      where: { id: exportPackageId }
    })
    if (!exportRecord) throw new NotFoundException("Export package not found")
    const project = await this.db.project.findUnique({
      where: { id: exportRecord.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("Export package not found")
    }
    return mapToDto(exportRecord, false)
  }

  async issueSignedDownloadUrl(
    exportPackageId: string,
    dto: ExportPackageSignedDownloadUrlDto,
    currentUser: CurrentUserPayload
  ): Promise<{
    artifactId: string
    expiresAtIso: string
    expiresInSeconds: number
    url: string
  }> {
    const exportRecord = await this.db.exportPackageRecord.findUnique({
      where: { id: exportPackageId }
    })
    if (!exportRecord) throw new NotFoundException("Export package not found")
    const project = await this.db.project.findUnique({
      where: { id: exportRecord.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("Export package not found")
    }
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.EXPORT_DOWNLOAD
      )
    ) {
      throw new ForbiddenException({
        code: "EXPORT_DOWNLOAD_FORBIDDEN",
        message: "User lacks export:download permission."
      })
    }

    if (
      (exportRecord.status as ExportPackageStatus) !== ExportPackageStatus.READY
    ) {
      throw new ConflictException({
        code: "EXPORT_NOT_READY",
        message: `Export package is in ${exportRecord.status}.`
      })
    }
    const artifactIds = exportRecord.artifactIds ?? []
    const requestedArtifactId = dto.artifactId ?? artifactIds[0]
    if (!requestedArtifactId) {
      throw new ConflictException({
        code: "EXPORT_NOT_READY",
        message: "Export package has no downloadable artifact."
      })
    }

    if (!artifactIds.includes(requestedArtifactId)) {
      throw new ConflictException({
        code: "EXPORT_DOWNLOAD_FORBIDDEN",
        message: "Artifact does not belong to this export package."
      })
    }

    const artifact = await this.db.artifact.findUnique({
      where: { id: requestedArtifactId }
    })
    if (!artifact) {
      throw new ConflictException({
        code: "EXPORT_NOT_READY",
        message: "Export artifact metadata is no longer available."
      })
    }

    const issued = await this.signedUrlService.issueDownloadUrl(
      {
        artifactId: artifact.id,
        artifactKind: artifact.kind,
        bucket: artifact.bucket,
        filenameHint: `${exportRecord.id}.${exportRecord.exportFormat.toLowerCase()}`,
        objectKey: artifact.objectKey,
        organizationId: artifact.organizationId,
        projectId: artifact.projectId,
        sha256: artifact.sha256 ?? undefined,
        visibility: artifact.visibility as ArtifactVisibility
      },
      currentUser
    )

    await this.db.auditEvent.create({
      data: {
        actorUserId: currentUser.id,
        entityId: exportRecord.id,
        entityType: EXPORT_PACKAGE_ENTITY_TYPE,
        eventType: EXPORT_PACKAGE_DOWNLOAD_REQUESTED_EVENT,
        metadata: {
          artifactId: artifact.id,
          artifactKind: artifact.kind,
          datasetVersionId: exportRecord.datasetVersionId,
          expiresAtIso: issued.expiresAtIso,
          expiresInSeconds: issued.expiresInSeconds
        },
        organizationId: project.organizationId,
        projectId: project.id,
        summary: `Signed download URL issued for export ${exportRecord.id}`
      }
    })

    return {
      artifactId: issued.artifactId,
      expiresAtIso: issued.expiresAtIso,
      expiresInSeconds: issued.expiresInSeconds,
      url: issued.url
    }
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

  private redactMetadata(
    metadata: Record<string, unknown> | null | undefined
  ): null | Record<string, unknown> {
    if (!metadata) return null
    const result: Record<string, unknown> = {}
    const banned = new Set([
      "rawText",
      "rawCsv",
      "rawJsonl",
      "rawPayload",
      "ocrText",
      "ssn",
      "creditCard",
      "personalEmail",
      "phoneNumber",
      "authorization",
      "serviceSignature"
    ])
    for (const [key, value] of Object.entries(metadata)) {
      if (banned.has(key)) continue
      result[key] = value
    }
    return result
  }

  private buildCallbackEndpoint(jobId: string): string {
    const apiPrefix =
      this.configService.get<string>("app.apiPrefix") ?? "api/v1"
    return `internal://backend/${apiPrefix}/internal/jobs/${jobId}/events`
  }

  private get db(): ExportsPrismaClient {
    return this.prisma as unknown as ExportsPrismaClient
  }
}

function mapToDto(
  record: ExportPackageRecordRecord,
  alreadyActive: boolean
): ExportPackageDto {
  void alreadyActive // not surfaced in DTO; reserved for future debug use.
  const status = record.status as ExportPackageStatus
  return {
    artifactIds: Array.isArray(record.artifactIds)
      ? [...record.artifactIds]
      : [],
    blockedReason: record.blockedReason ?? null,
    createdAt: toIsoString(record.createdAt),
    createdByJobId: record.createdByJobId ?? null,
    createdByUserId: record.createdByUserId,
    datasetId: record.datasetId,
    datasetVersionId: record.datasetVersionId,
    exportFormat: record.exportFormat,
    failureReason: record.failureReason ?? null,
    id: record.id,
    metadata: record.metadata ?? null,
    organizationId: record.organizationId,
    policyVersion: record.policyVersion,
    projectId: record.projectId,
    riskProfile: record.riskProfile ?? null,
    signedDownloadAvailable:
      status === ExportPackageStatus.READY &&
      Array.isArray(record.artifactIds) &&
      record.artifactIds.length > 0,
    status,
    updatedAt: toIsoString(record.updatedAt)
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}
