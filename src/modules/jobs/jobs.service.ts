import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  JobEventRecord,
  MembershipRecord,
  PlatformJobRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import type { JobEventDto } from "./dto/job-event.dto"
import type {
  PlatformJobDto,
  PlatformJobListItemDto
} from "./dto/platform-job.dto"
import { JobEventService } from "./job-event.service"
import { deriveJobProgressView } from "./job-progress.mapper"
import {
  isTerminalPlatformJobStatus,
  PlatformJobStatus
} from "./job-state-machine"

interface JobsPrismaClient {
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
    findMany(args: {
      orderBy?: Record<string, string>
      take?: number
      where: { projectId: string }
    }): Promise<PlatformJobRecord[]>
    findUnique(args: {
      where: { id: string }
    }): Promise<null | PlatformJobRecord>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<null | ProjectRecord>
  }
}

/**
 * JobsService exposes frontend polling APIs for PlatformJob and JobEvent
 * (PRD §5.7). It enforces project scope by computing the caller's effective
 * permissions through ProjectWorkspacePermissionService.
 *
 * Mutating endpoints are limited to cancel for MVP — analyze/apply/export are
 * implemented in their respective workflow modules and reuse JobEventService
 * to drive the state machine.
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly jobEventService: JobEventService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async getById(
    jobId: string,
    currentUser: CurrentUserPayload
  ): Promise<PlatformJobDto> {
    const job = await this.loadJob(jobId)
    await this.assertProjectAccess(
      job.projectId,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )
    return mapJobToDto(job)
  }

  async listForProject(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<PlatformJobListItemDto[]> {
    await this.assertProjectAccess(
      projectId,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )
    const jobs = await this.db.platformJob.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      where: { projectId }
    })
    return jobs.map(mapJobToListItemDto)
  }

  async listEvents(
    jobId: string,
    currentUser: CurrentUserPayload
  ): Promise<JobEventDto[]> {
    const job = await this.loadJob(jobId)
    await this.assertProjectAccess(
      job.projectId,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )
    const events = await this.jobEventService.listEventsForJob(job.id)
    return events.map(mapEventToDto)
  }

  async cancel(
    jobId: string,
    currentUser: CurrentUserPayload
  ): Promise<PlatformJobDto> {
    const job = await this.loadJob(jobId)
    await this.assertProjectAccess(
      job.projectId,
      currentUser,
      ProjectWorkspacePermission.DATASET_ANALYZE
    )

    const status = job.status as PlatformJobStatus
    if (isTerminalPlatformJobStatus(status)) {
      throw new ConflictException({
        code: "JOB_TERMINAL",
        message: `PlatformJob is in terminal status ${status} and cannot be cancelled.`
      })
    }
    if (status === PlatformJobStatus.CANCELLING) {
      throw new ConflictException({
        code: "JOB_ALREADY_CANCELLING",
        message: "PlatformJob is already cancelling."
      })
    }
    const result = await this.jobEventService.append({
      message: "Cancellation requested by user",
      platformJobId: job.id,
      stage: "CANCEL_REQUESTED",
      status:
        status === PlatformJobStatus.QUEUED
          ? PlatformJobStatus.CANCELLED
          : PlatformJobStatus.CANCELLING
    })
    return mapJobToDto(result.job)
  }

  private async loadJob(jobId: string): Promise<PlatformJobRecord> {
    const job = await this.db.platformJob.findUnique({ where: { id: jobId } })
    if (!job) throw new NotFoundException("Job not found")
    return job
  }

  private async assertProjectAccess(
    projectId: string,
    currentUser: CurrentUserPayload,
    permission: Parameters<
      ProjectWorkspacePermissionService["hasPermission"]
    >[1]
  ): Promise<void> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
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
    if (!this.projectWorkspacePermissions.hasPermission(access, permission)) {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "User does not have access to this job."
      })
    }
  }

  private get db(): JobsPrismaClient {
    return this.prisma as unknown as JobsPrismaClient
  }
}

function mapJobToDto(job: PlatformJobRecord): PlatformJobDto {
  const view = deriveJobProgressView({
    reportedProgress: job.progress ?? null,
    reportedStepCount: job.stepCount ?? null,
    reportedStepIndex: job.stepIndex ?? null,
    stage: job.stage ?? null,
    status: job.status as PlatformJobStatus
  })
  return {
    actionPlanId: job.actionPlanId ?? null,
    computeRunId: job.computeRunId ?? null,
    createdAt: toIsoString(job.createdAt),
    datasetId: job.datasetId ?? null,
    datasetVersionId: job.datasetVersionId ?? null,
    errorCode: job.errorCode ?? null,
    errorMessage: job.errorMessage ?? null,
    finishedAt: job.finishedAt ? toIsoString(job.finishedAt) : null,
    id: job.id,
    jobType: job.jobType,
    organizationId: job.organizationId,
    progress: view.progress,
    projectId: job.projectId,
    requestedByUserId: job.requestedByUserId,
    retryable: job.retryable ?? null,
    stage: view.stage,
    stageLabel: view.stageLabel,
    startedAt: job.startedAt ? toIsoString(job.startedAt) : null,
    status: job.status as PlatformJobStatus,
    stepCount: view.stepCount,
    stepIndex: view.stepIndex
  }
}

function mapJobToListItemDto(job: PlatformJobRecord): PlatformJobListItemDto {
  const view = deriveJobProgressView({
    reportedProgress: job.progress ?? null,
    reportedStepCount: job.stepCount ?? null,
    reportedStepIndex: job.stepIndex ?? null,
    stage: job.stage ?? null,
    status: job.status as PlatformJobStatus
  })
  return {
    createdAt: toIsoString(job.createdAt),
    datasetVersionId: job.datasetVersionId ?? null,
    finishedAt: job.finishedAt ? toIsoString(job.finishedAt) : null,
    id: job.id,
    jobType: job.jobType,
    progress: view.progress,
    stage: view.stage,
    status: job.status as PlatformJobStatus
  }
}

function mapEventToDto(event: JobEventRecord): JobEventDto {
  return {
    artifactIds: Array.isArray(event.artifactIds) ? [...event.artifactIds] : [],
    createdAt: toIsoString(event.createdAt),
    id: event.id,
    message: event.message ?? null,
    payload: event.payload ?? null,
    platformJobId: event.platformJobId,
    progress: event.progress ?? null,
    stage: event.stage,
    status: event.status,
    stepCount: event.stepCount ?? null,
    stepIndex: event.stepIndex ?? null
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}
