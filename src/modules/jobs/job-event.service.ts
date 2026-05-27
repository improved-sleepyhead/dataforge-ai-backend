import { ConflictException, Injectable } from "@nestjs/common"

import type {
  JobEventRecord,
  JobEventWriteData,
  PlatformJobRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { sanitizeJobEventMessage } from "./job-event-redaction"
import { deriveJobProgressView } from "./job-progress.mapper"
import {
  applyPlatformJobTransition,
  PlatformJobStateTransitionError,
  PlatformJobStatus,
  TERMINAL_PLATFORM_JOB_STATUSES
} from "./job-state-machine"

/**
 * Input for appending a JobEvent. `artifactIds` references must already be
 * registered (or registered in the same transaction) in the artifacts table —
 * this service does not register artifacts itself; that responsibility lives
 * in the internal status bridge controller (TASK-016).
 */
export interface AppendJobEventInput {
  artifactIds?: readonly string[]
  message?: null | string
  payload?: null | Record<string, unknown>
  platformJobId: string
  progress?: null | number
  stage: string
  status: string
  stepCount?: null | number
  stepIndex?: null | number
}

export interface AppendJobEventResult {
  /** New JobEvent record. */
  event: JobEventRecord
  /** PlatformJob aggregate after applying status/stage/progress changes. */
  job: PlatformJobRecord
  /** True when status was a terminal duplicate that we recorded but ignored. */
  duplicateTerminal: boolean
}

interface JobEventPrismaClient {
  $transaction<T>(fn: (tx: JobEventPrismaClient) => Promise<T>): Promise<T>
  jobEvent: {
    create(args: { data: JobEventWriteData }): Promise<JobEventRecord>
    findMany(args: {
      orderBy?: Record<string, string>
      take?: number
      where: { platformJobId: string }
    }): Promise<JobEventRecord[]>
  }
  platformJob: {
    findUnique(args: {
      where: { id: string }
    }): Promise<null | PlatformJobRecord>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<PlatformJobRecord>
  }
}

/**
 * JobEventService is the single writer for JobEvent + PlatformJob lifecycle
 * updates. It enforces the PlatformJob state machine, snaps progress through
 * the step-based mapper and treats duplicate terminal status as idempotent.
 *
 * The service does not validate service-to-service signatures or artifact
 * scope — that is the controller layer (TASK-016). Consumers are:
 *   - the analyze endpoint (creates QUEUED then transitions to RUNNING);
 *   - the internal status bridge controller (forwards Python events);
 *   - the job cancel endpoint (transitions RUNNING -> CANCELLING).
 */
@Injectable()
export class JobEventService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns events for a job in append order. The caller must pre-validate
   * project scope; this method does not check membership.
   */
  async listEventsForJob(jobId: string): Promise<JobEventRecord[]> {
    return this.db.jobEvent.findMany({
      orderBy: { createdAt: "asc" },
      where: { platformJobId: jobId }
    })
  }

  /**
   * Appends a JobEvent and updates the PlatformJob aggregate inside a single
   * Prisma transaction. Returns whether the call resulted in an applied
   * transition or an idempotent duplicate-terminal no-op.
   */
  async append(input: AppendJobEventInput): Promise<AppendJobEventResult> {
    return this.db.$transaction(async tx => {
      const job = await tx.platformJob.findUnique({
        where: { id: input.platformJobId }
      })
      if (!job) {
        throw new ConflictException({
          code: "JOB_NOT_FOUND",
          message: `PlatformJob ${input.platformJobId} not found`
        })
      }

      const previousStatus = job.status as PlatformJobStatus
      const incomingStatus = input.status as PlatformJobStatus

      let duplicateTerminal = false
      let nextStatus = previousStatus
      try {
        const transition = applyPlatformJobTransition(
          previousStatus,
          incomingStatus
        )
        if (transition.kind === "applied") {
          nextStatus = transition.to
        }
        if (transition.kind === "ignored_duplicate_terminal") {
          duplicateTerminal = true
        }
      } catch (error) {
        if (error instanceof PlatformJobStateTransitionError) {
          throw new ConflictException({
            code: error.code,
            details: { from: error.from, to: error.to },
            message: error.message
          })
        }
        throw error
      }

      const event = await tx.jobEvent.create({
        data: {
          artifactIds: [...(input.artifactIds ?? [])],
          message: sanitizeJobEventMessage(input.message),
          payload: input.payload ?? null,
          platformJobId: job.id,
          progress: input.progress ?? null,
          stage: input.stage,
          status: input.status,
          stepCount: input.stepCount ?? null,
          stepIndex: input.stepIndex ?? null
        }
      })

      const isTerminalNow = TERMINAL_PLATFORM_JOB_STATUSES.has(nextStatus)
      const wasTerminal = TERMINAL_PLATFORM_JOB_STATUSES.has(previousStatus)
      const updateData: Record<string, unknown> = {}

      if (!wasTerminal) {
        const view = deriveJobProgressView({
          reportedProgress: input.progress ?? null,
          reportedStepCount: input.stepCount ?? null,
          reportedStepIndex: input.stepIndex ?? null,
          stage: input.stage,
          status: nextStatus
        })
        updateData.status = nextStatus
        updateData.stage = input.stage
        updateData.progress = Math.max(job.progress ?? 0, view.progress)
        updateData.stepIndex = view.stepIndex ?? null
        updateData.stepCount = view.stepCount ?? null
        if (
          previousStatus === PlatformJobStatus.QUEUED &&
          nextStatus === PlatformJobStatus.RUNNING
        ) {
          updateData.startedAt = new Date()
        }
        if (!wasTerminal && isTerminalNow) {
          updateData.finishedAt = new Date()
        }
      }

      const updatedJob = wasTerminal
        ? job
        : Object.keys(updateData).length > 0
          ? await tx.platformJob.update({
              data: updateData,
              where: { id: job.id }
            })
          : job

      return {
        duplicateTerminal,
        event,
        job: updatedJob
      }
    })
  }

  /**
   * Convenience helper used by the analyze endpoint and test fixtures to
   * record the initial QUEUED event right after creating the PlatformJob.
   */
  async appendInitialQueuedEvent(jobId: string): Promise<JobEventRecord> {
    const result = await this.append({
      platformJobId: jobId,
      stage: "QUEUED",
      status: PlatformJobStatus.QUEUED
    })
    return result.event
  }

  private get db(): JobEventPrismaClient {
    return this.prisma as unknown as JobEventPrismaClient
  }
}
