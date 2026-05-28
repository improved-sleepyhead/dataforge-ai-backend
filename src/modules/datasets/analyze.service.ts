import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  PlatformJobRecord,
  PlatformJobWriteData,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ComputeClientService } from "../compute/compute-client.service"
import type { BackendArtifactRef } from "../compute/compute-contract.mapper"
import { ComputeServiceError } from "../compute/compute-errors"
import { JobEventService } from "../jobs/job-event.service"
import { PlatformJobStatus } from "../jobs/job-state-machine"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import type { AnalyzeDatasetVersionResponseDto } from "./dto/analyze.dto"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"

const ANALYZE_JOB_TYPE = "ANALYZE_ONLY"
const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"

interface AnalyzePrismaClient {
  artifact: {
    findMany(args: {
      where: { datasetVersionId: string; kind: { in: string[] } }
    }): Promise<
      {
        bucket: string
        id: string
        kind: string
        objectKey: string
        schemaVersion: null | string
        sha256: null | string
        uri: string
      }[]
    >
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
  platformJob: {
    create(args: { data: PlatformJobWriteData }): Promise<PlatformJobRecord>
    findFirst(args: {
      where: {
        datasetVersionId: string
        jobType: string
        status?: { in: string[] }
      }
    }): Promise<PlatformJobRecord | null>
    findUnique(args: {
      where: {
        projectId_idempotencyKey?: { idempotencyKey: string; projectId: string }
      }
    }): Promise<PlatformJobRecord | null>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<PlatformJobRecord>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

const ACTIVE_JOB_STATUSES: string[] = [
  PlatformJobStatus.QUEUED,
  PlatformJobStatus.RUNNING,
  PlatformJobStatus.CANCELLING
]

const ANALYZE_SOURCE_KINDS = ["RAW_ARCHIVE"]

/**
 * AnalyzeService dispatches `ANALYZE_ONLY` jobs (PRD §3.3).
 *
 * Lifecycle:
 *   1. validate user has dataset:analyze and the version is RAW/PROFILED;
 *   2. dedup against any active ANALYZE_ONLY for the same DatasetVersion;
 *   3. honor optional idempotencyKey (unique per project) so repeated
 *      requests return the same job;
 *   4. create PlatformJob(jobType=ANALYZE_ONLY, status=QUEUED), append the
 *      initial JobEvent(stage=ANALYZE_STARTED, status=QUEUED);
 *   5. dispatch the signed analyze request to Python with source artifact
 *      refs and callback context;
 *   6. on dispatch failure mark the job FAILED with stable error code;
 *   7. on dispatch success move the job to RUNNING with stage=ANALYZE_STARTED
 *      and persist computeRunId. ANALYZE_ONLY does NOT mutate the source
 *      DatasetVersion — the RAW->PROFILED transition happens later when the
 *      status bridge reports COMPLETED.
 */
@Injectable()
export class AnalyzeService {
  private readonly logger = new Logger(AnalyzeService.name)

  constructor(
    private readonly computeClient: ComputeClientService,
    private readonly configService: ConfigService,
    private readonly jobEventService: JobEventService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly datasetWorkflowPermissions: DatasetWorkflowPermissionService
  ) {}

  async analyze(
    versionId: string,
    options: { idempotencyKey?: string },
    currentUser: CurrentUserPayload
  ): Promise<AnalyzeDatasetVersionResponseDto> {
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
    const access = this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      project.id
    )
    const decision = this.datasetWorkflowPermissions.canRunAnalyze({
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

    if (options.idempotencyKey) {
      const existing = await this.db.platformJob.findUnique({
        where: {
          projectId_idempotencyKey: {
            idempotencyKey: options.idempotencyKey,
            projectId: project.id
          }
        }
      })
      if (existing) {
        return {
          alreadyActive: true,
          datasetVersionId: version.id,
          jobId: existing.id,
          jobType: ANALYZE_JOB_TYPE,
          status: existing.status
        }
      }
    }

    const active = await this.db.platformJob.findFirst({
      where: {
        datasetVersionId: version.id,
        jobType: ANALYZE_JOB_TYPE,
        status: { in: ACTIVE_JOB_STATUSES }
      }
    })
    if (active) {
      return {
        alreadyActive: true,
        datasetVersionId: version.id,
        jobId: active.id,
        jobType: ANALYZE_JOB_TYPE,
        status: active.status
      }
    }

    const sourceArtifacts = await this.db.artifact.findMany({
      where: {
        datasetVersionId: version.id,
        kind: { in: ANALYZE_SOURCE_KINDS }
      }
    })
    if (sourceArtifacts.length === 0) {
      throw new ConflictException({
        code: "DATASET_VERSION_NOT_ANALYZABLE",
        message: "Dataset version has no RAW_ARCHIVE artifact registered yet."
      })
    }

    const job = await this.db.platformJob.create({
      data: {
        datasetId: dataset.id,
        datasetVersionId: version.id,
        idempotencyKey: options.idempotencyKey ?? null,
        jobType: ANALYZE_JOB_TYPE,
        organizationId: project.organizationId,
        projectId: project.id,
        requestPayloadSummary: {
          policyVersion: project.policyVersion ?? DEFAULT_POLICY_VERSION,
          riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE,
          sourceArtifactCount: sourceArtifacts.length
        },
        requestedByUserId: currentUser.id,
        status: PlatformJobStatus.QUEUED
      }
    })
    await this.jobEventService.appendInitialQueuedEvent(job.id)

    try {
      const dispatched = await this.computeClient.dispatchAnalyze({
        callbackEndpoint: this.buildCallbackEndpoint(job.id),
        datasetId: dataset.id,
        datasetVersionId: version.id,
        organizationId: project.organizationId,
        platformJobId: job.id,
        policyVersion: project.policyVersion ?? DEFAULT_POLICY_VERSION,
        projectId: project.id,
        riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE,
        sourceArtifacts: sourceArtifacts.map(asArtifactRef)
      })

      // Move QUEUED -> RUNNING with the canonical first analyze stage. We
      // do not yet persist computeRunId via the JobEventService (it does not
      // own that field); update directly through Prisma.
      await this.jobEventService.append({
        message: "Analyze dispatched to compute",
        platformJobId: job.id,
        stage: "ANALYZE_STARTED",
        status: PlatformJobStatus.RUNNING
      })
      await this.db.platformJob.update({
        data: { computeRunId: dispatched.compute_run_id },
        where: { id: job.id }
      })
      // PRD section 4.3 / TASK-025: emit ANALYZE_JOB_STARTED user-facing
      // audit event (metadata only, no raw PII / signed URLs).
      await this.db.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: job.id,
          entityType: "PlatformJob",
          eventType: "ANALYZE_JOB_STARTED",
          metadata: {
            datasetVersionId: version.id,
            jobType: ANALYZE_JOB_TYPE,
            policyVersion: project.policyVersion ?? DEFAULT_POLICY_VERSION,
            riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE,
            sourceArtifactCount: sourceArtifacts.length
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `Analyze job ${job.id} dispatched`
        }
      })
      return {
        alreadyActive: false,
        datasetVersionId: version.id,
        jobId: job.id,
        jobType: ANALYZE_JOB_TYPE,
        status: PlatformJobStatus.RUNNING
      }
    } catch (error) {
      const errorCode =
        error instanceof ComputeServiceError ? error.code : "COMPUTE_JOB_FAILED"
      const retryable =
        error instanceof ComputeServiceError ? error.retryable : false
      this.logger.warn(
        `Analyze dispatch for job ${job.id} failed with ${errorCode}`
      )
      await this.jobEventService.append({
        message: "Compute dispatch failed",
        platformJobId: job.id,
        stage: "DISPATCH_FAILED",
        status: PlatformJobStatus.FAILED
      })
      await this.db.platformJob.update({
        data: {
          errorCode,
          errorMessage: "Compute dispatch failed",
          retryable
        },
        where: { id: job.id }
      })
      throw error
    }
  }

  private buildCallbackEndpoint(jobId: string): string {
    const apiPrefix =
      this.configService.get<string>("app.apiPrefix") ?? "api/v1"
    return `internal://backend/${apiPrefix}/internal/jobs/${jobId}/events`
  }

  private get db(): AnalyzePrismaClient {
    return this.prisma as unknown as AnalyzePrismaClient
  }
}

function asArtifactRef(artifact: {
  id: string
  kind: string
  schemaVersion: null | string
  sha256: null | string
  uri: string
}): BackendArtifactRef {
  return {
    artifactId: artifact.id,
    kind: artifact.kind,
    schemaVersion: artifact.schemaVersion ?? undefined,
    sha256: artifact.sha256 ?? undefined,
    uri: artifact.uri
  }
}
