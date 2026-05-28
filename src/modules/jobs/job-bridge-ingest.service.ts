import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import {
  ArtifactScopeError,
  ArtifactScopeValidator
} from "../artifacts/artifact-scope.validator"
import type {
  JobEventRecord,
  PlatformJobRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import {
  isArtifactKindAllowedForJobType,
  resolveArtifactVisibility
} from "./internal-job-event-policies"
import {
  applyPlatformJobTransition,
  PlatformJobStateTransitionError,
  PlatformJobStatus,
  TERMINAL_PLATFORM_JOB_STATUSES
} from "./job-state-machine"
import { sanitizeJobEventMessage } from "./job-event-redaction"
import { deriveJobProgressView } from "./job-progress.mapper"

export interface BridgeArtifactInput {
  kind: string
  uri: string
  sha256?: string
  schemaVersion?: string
  sizeBytes?: bigint | number
  contentType?: string
}

export interface BridgeIngestInput {
  artifacts?: readonly BridgeArtifactInput[]
  computeRunId?: string
  message?: null | string
  platformJobId: string
  progress?: null | number
  stage: string
  status: string
  stepCount?: null | number
  stepIndex?: null | number
}

export interface BridgeIngestResult {
  duplicateTerminal: boolean
  event: JobEventRecord
  job: PlatformJobRecord
  registeredArtifactIds: string[]
}

interface ArtifactRecordLike {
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
  sizeBytes: bigint | null
  uri: string
  visibility: string
}

interface BridgePrismaClient {
  $transaction<T>(fn: (tx: BridgePrismaClient) => Promise<T>): Promise<T>
  artifact: {
    create(args: {
      data: Omit<ArtifactRecordLike, "id">
    }): Promise<ArtifactRecordLike>
    findUnique(args: {
      where: { bucket_objectKey: { bucket: string; objectKey: string } }
    }): Promise<ArtifactRecordLike | null>
    findMany(args: {
      where: { platformJobId: string }
    }): Promise<ArtifactRecordLike[]>
    updateMany(args: {
      data: Partial<ArtifactRecordLike>
      where: {
        kind?: { in: string[] }
        platformJobId: string
      }
    }): Promise<{ count: number }>
  }
  datasetVersion: {
    create(args: {
      data: {
        createdByJobId?: null | string
        createdByUserId: string
        datasetId: string
        decisionPolicyVersion?: null | string
        inputManifestHash?: null | string
        outputManifestHash?: null | string
        parentVersionId?: null | string
        policyVersion?: null | string
        sourceActionPlanId?: null | string
        state: string
        summary?: null | Record<string, unknown>
        versionName: string
      }
    }): Promise<{ id: string; state: string; versionName: string }>
    findFirst(args: {
      orderBy?: Record<string, string>
      where: { datasetId: string; versionName: { startsWith: string } }
    }): Promise<{ id: string; versionName: string } | null>
    findUnique(args: { where: { id: string } }): Promise<{
      createdByUserId: string
      datasetId: string
      id: string
      state: string
    } | null>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<{ id: string; state: string }>
  }
  actionPlanRecord: {
    findUnique(args: { where: { id: string } }): Promise<{
      configHash: string
      id: string
      sourceDatasetVersionId: string
      status: string
      targetVersionName: null | string
    } | null>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<{ id: string; status: string }>
  }
  exportPackageRecord: {
    findFirst(args: { where: { createdByJobId: string } }): Promise<{
      artifactIds: string[]
      datasetVersionId: string
      id: string
      status: string
    } | null>
    update(args: {
      data: Record<string, unknown>
      where: { id: string }
    }): Promise<{ id: string; status: string }>
  }
  auditEvent: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>
  }
  jobEvent: {
    create(args: {
      data: {
        artifactIds?: string[]
        message?: null | string
        payload?: null | Record<string, unknown>
        platformJobId: string
        progress?: null | number
        stage: string
        status: string
        stepCount?: null | number
        stepIndex?: null | number
      }
    }): Promise<JobEventRecord>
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

const PARSED_S3_URI = /^s3:\/\/([^/]+)\/(.+)$/

/**
 * JobBridgeIngestService is the only writer triggered by the Python status
 * bridge (PRD §5.7 + §6.5). It is responsible for:
 *
 *   - asserting the PlatformJob exists and is not terminal;
 *   - validating artifact refs against the project/job/version scope before
 *     any DB write (ArtifactScopeValidator);
 *   - rejecting artifact kinds that are not allowed for the job's jobType;
 *   - assigning artifact visibility through backend policy
 *     (resolveArtifactVisibility) — never trusting Python visibility hints;
 *   - upserting Artifact records linked to the job and the job's
 *     DatasetVersion (when present);
 *   - delegating PlatformJob aggregate transitions to the same logic used by
 *     JobEventService (state machine + progress mapper);
 *   - recording the JobEvent with the registered artifact ids.
 *
 * Service signature validation happens at the controller layer
 * (ServiceSignatureGuard); this service trusts that authentication has
 * already passed.
 */
@Injectable()
export class JobBridgeIngestService {
  constructor(
    private readonly artifactScopeValidator: ArtifactScopeValidator,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService
  ) {}

  async ingest(input: BridgeIngestInput): Promise<BridgeIngestResult> {
    const incomingStatus = input.status as PlatformJobStatus
    if (!isKnownStatus(incomingStatus)) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: `Unknown PlatformJob status: ${input.status}`
      })
    }

    const expectedBucket = this.configService.getOrThrow<string>(
      "objectStorage.bucket"
    )

    return this.db.$transaction(async tx => {
      const job = await tx.platformJob.findUnique({
        where: { id: input.platformJobId }
      })
      if (!job) {
        throw new NotFoundException({
          code: "JOB_NOT_FOUND",
          message: `PlatformJob ${input.platformJobId} not found`
        })
      }

      const previousStatus = job.status as PlatformJobStatus

      let duplicateTerminal = false
      let nextStatus = previousStatus
      try {
        const transition = applyPlatformJobTransition(
          previousStatus,
          incomingStatus
        )
        if (transition.kind === "applied") nextStatus = transition.to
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

      const registeredArtifactIds: string[] = []
      const artifacts: readonly BridgeArtifactInput[] = input.artifacts ?? []
      if (!duplicateTerminal && artifacts.length > 0) {
        for (const artifact of artifacts) {
          const id = await this.registerArtifact(tx, job, artifact, {
            expectedBucket
          })
          registeredArtifactIds.push(id)
        }
      } else if (duplicateTerminal && artifacts.length > 0) {
        // Duplicate terminal events are idempotent. We do NOT register new
        // artifacts because they would double-count and bypass the original
        // workflow that landed on the terminal state.
      }

      const event = await tx.jobEvent.create({
        data: {
          artifactIds: registeredArtifactIds,
          message: sanitizeJobEventMessage(input.message),
          payload: redactBridgePayload(input),
          platformJobId: job.id,
          progress: input.progress ?? null,
          stage: input.stage,
          status: input.status,
          stepCount: input.stepCount ?? null,
          stepIndex: input.stepIndex ?? null
        }
      })

      const wasTerminal = TERMINAL_PLATFORM_JOB_STATUSES.has(previousStatus)
      const isTerminalNow = TERMINAL_PLATFORM_JOB_STATUSES.has(nextStatus)
      let updatedJob: PlatformJobRecord = job
      if (!wasTerminal) {
        const view = deriveJobProgressView({
          reportedProgress: input.progress ?? null,
          reportedStepCount: input.stepCount ?? null,
          reportedStepIndex: input.stepIndex ?? null,
          stage: input.stage,
          status: nextStatus
        })
        const updateData: Record<string, unknown> = {
          progress: Math.max(job.progress ?? 0, view.progress),
          stage: input.stage,
          status: nextStatus,
          stepCount: view.stepCount ?? null,
          stepIndex: view.stepIndex ?? null
        }
        if (
          previousStatus === PlatformJobStatus.QUEUED &&
          nextStatus === PlatformJobStatus.RUNNING
        ) {
          updateData.startedAt = new Date()
        }
        if (input.computeRunId !== undefined) {
          updateData.computeRunId = input.computeRunId
        }
        if (isTerminalNow) {
          updateData.finishedAt = new Date()
        }
        updatedJob = await tx.platformJob.update({
          data: updateData,
          where: { id: job.id }
        })
      }

      // PRD §3.3 acceptance: a successful ANALYZE_ONLY moves a RAW
      // DatasetVersion to PROFILED only after compute completion. We do this
      // inside the same transaction so terminal status, JobEvent and version
      // state stay consistent.
      if (
        !wasTerminal &&
        nextStatus === PlatformJobStatus.COMPLETED &&
        job.jobType === "ANALYZE_ONLY" &&
        typeof job.datasetVersionId === "string"
      ) {
        const version = await tx.datasetVersion.findUnique({
          where: { id: job.datasetVersionId }
        })
        const jobArtifacts = await tx.artifact.findMany({
          where: { platformJobId: job.id }
        })
        if (
          version &&
          version.state === "RAW" &&
          hasMinimumAnalyzeArtifacts(jobArtifacts)
        ) {
          await tx.datasetVersion.update({
            data: { state: "PROFILED" },
            where: { id: job.datasetVersionId }
          })
        }
      }

      // PRD §3.7 acceptance: a successful APPLY_SELECTED_ACTIONS creates a
      // CANDIDATE DatasetVersion linked to the ActionPlanRecord, but only
      // when at least one PREPARED_DATASET artifact has been registered. The
      // source DatasetVersion is never mutated. On FAILED, we propagate the
      // failure to the linked ActionPlanRecord so the workflow does not stay
      // in RUNNING.
      if (
        !wasTerminal &&
        job.jobType === "APPLY_SELECTED_ACTIONS" &&
        typeof job.actionPlanId === "string"
      ) {
        if (nextStatus === PlatformJobStatus.COMPLETED) {
          const plan = await tx.actionPlanRecord.findUnique({
            where: { id: job.actionPlanId }
          })
          if (plan && plan.status === "RUNNING") {
            const jobArtifacts = await tx.artifact.findMany({
              where: { platformJobId: job.id }
            })
            if (hasMinimumApplyArtifacts(jobArtifacts)) {
              const sourceVersion = await tx.datasetVersion.findUnique({
                where: { id: plan.sourceDatasetVersionId }
              })
              if (sourceVersion) {
                const versionName = await this.allocateCandidateVersionName(
                  tx,
                  sourceVersion.datasetId,
                  plan.targetVersionName
                )
                const candidate = await tx.datasetVersion.create({
                  data: {
                    createdByJobId: job.id,
                    createdByUserId: job.requestedByUserId,
                    datasetId: sourceVersion.datasetId,
                    parentVersionId: sourceVersion.id,
                    sourceActionPlanId: plan.id,
                    state: "CANDIDATE",
                    versionName
                  }
                })
                await tx.artifact.updateMany({
                  data: { datasetVersionId: candidate.id },
                  where: {
                    kind: { in: [...APPLY_PREPARED_KINDS] },
                    platformJobId: job.id
                  }
                })
                await tx.actionPlanRecord.update({
                  data: {
                    status: "MATERIALIZED",
                    targetDatasetVersionId: candidate.id
                  },
                  where: { id: plan.id }
                })
              }
            }
          }
        } else if (nextStatus === PlatformJobStatus.FAILED) {
          const plan = await tx.actionPlanRecord.findUnique({
            where: { id: job.actionPlanId }
          })
          if (plan && plan.status === "RUNNING") {
            await tx.actionPlanRecord.update({
              data: { status: "FAILED" },
              where: { id: plan.id }
            })
          }
        }
      }

      // PRD §3.9 acceptance: a successful EXPORT_DATASET promotes the
      // ExportPackageRecord to READY when at least one EXPORT_PACKAGE
      // artifact has been registered. On FAILED, the record is marked
      // FAILED and no signed download URL becomes available.
      if (
        !wasTerminal &&
        job.jobType === "EXPORT_DATASET" &&
        (nextStatus === PlatformJobStatus.COMPLETED ||
          nextStatus === PlatformJobStatus.FAILED)
      ) {
        const exportRecord = await tx.exportPackageRecord.findFirst({
          where: { createdByJobId: job.id }
        })
        if (exportRecord) {
          if (nextStatus === PlatformJobStatus.COMPLETED) {
            const jobArtifacts = await tx.artifact.findMany({
              where: { platformJobId: job.id }
            })
            const exportArtifactIds = jobArtifacts
              .filter(artifact => artifact.kind === "EXPORT_PACKAGE")
              .map(artifact => artifact.id)
            if (exportArtifactIds.length > 0) {
              await tx.exportPackageRecord.update({
                data: {
                  artifactIds: exportArtifactIds,
                  status: "READY"
                },
                where: { id: exportRecord.id }
              })
            } else {
              await tx.exportPackageRecord.update({
                data: {
                  failureReason: "EXPORT_PACKAGE_ARTIFACT_MISSING",
                  status: "FAILED"
                },
                where: { id: exportRecord.id }
              })
            }
          } else {
            await tx.exportPackageRecord.update({
              data: {
                failureReason: input.message ?? "EXPORT_FAILED",
                status: "FAILED"
              },
              where: { id: exportRecord.id }
            })
          }
        }
      }

      // PRD section 4.3 / TASK-025: emit COMPUTE_JOB_COMPLETED user-facing
      // audit when a PlatformJob first reaches COMPLETED. System actor
      // because the bridge runs under service signature, not user JWT.
      if (
        !wasTerminal &&
        nextStatus === PlatformJobStatus.COMPLETED &&
        !duplicateTerminal
      ) {
        await tx.auditEvent.create({
          data: {
            actorUserId: null,
            entityId: job.id,
            entityType: "PlatformJob",
            eventType: "COMPUTE_JOB_COMPLETED",
            metadata: {
              datasetVersionId: job.datasetVersionId ?? null,
              jobType: job.jobType,
              registeredArtifactCount: registeredArtifactIds.length
            },
            organizationId: job.organizationId,
            projectId: job.projectId,
            summary: `PlatformJob ${job.id} (${job.jobType}) completed`
          }
        })
      }

      return {
        duplicateTerminal,
        event,
        job: updatedJob,
        registeredArtifactIds
      }
    })
  }

  private async allocateCandidateVersionName(
    tx: BridgePrismaClient,
    datasetId: string,
    requestedName: null | string
  ): Promise<string> {
    const fallbackPrefix = `cand_${Date.now()}`
    const baseName = (requestedName ?? "").trim() || fallbackPrefix
    // Search by prefix to deduplicate concurrent applies with the same target
    // name. We append _<counter> when the exact name already exists.
    const last = await tx.datasetVersion.findFirst({
      orderBy: { versionName: "desc" },
      where: { datasetId, versionName: { startsWith: baseName } }
    })
    if (!last) return baseName
    if (last.versionName === baseName) return `${baseName}_2`
    const match = /_(\d+)$/.exec(last.versionName)
    const next = match ? Number(match[1]) + 1 : 2
    return `${baseName}_${next}`
  }

  private async registerArtifact(
    tx: BridgePrismaClient,
    job: PlatformJobRecord,
    artifact: BridgeArtifactInput,
    options: { expectedBucket: string }
  ): Promise<string> {
    if (!isArtifactKindAllowedForJobType(job.jobType, artifact.kind)) {
      throw new BadRequestException({
        code: "ARTIFACT_KIND_NOT_ALLOWED",
        details: { jobType: job.jobType, kind: artifact.kind },
        message: `Artifact kind ${artifact.kind} is not allowed for ${job.jobType}.`
      })
    }

    const parsed = parseS3Uri(artifact.uri)
    if (parsed === null) {
      throw new BadRequestException({
        code: "ARTIFACT_OUT_OF_SCOPE",
        message: "Artifact URI must use the s3:// scheme."
      })
    }

    try {
      this.artifactScopeValidator.validate(
        {
          bucket: parsed.bucket,
          objectKey: parsed.objectKey,
          uri: artifact.uri
        },
        {
          datasetId: job.datasetId ?? undefined,
          datasetVersionId: job.datasetVersionId ?? undefined,
          expectedBucket: options.expectedBucket,
          organizationId: job.organizationId,
          platformJobId: job.id,
          projectId: job.projectId
        }
      )
    } catch (error) {
      if (error instanceof ArtifactScopeError) {
        throw new BadRequestException({
          code: "ARTIFACT_OUT_OF_SCOPE",
          details: error.details,
          message: error.message
        })
      }
      throw error
    }

    const existing = await tx.artifact.findUnique({
      where: {
        bucket_objectKey: {
          bucket: parsed.bucket,
          objectKey: parsed.objectKey
        }
      }
    })
    if (existing) {
      // Idempotent re-registration: the same (bucket, objectKey) maps to one
      // artifact id. This protects against duplicate bridge events.
      if (existing.platformJobId !== job.id) {
        throw new ConflictException({
          code: "CONFLICT",
          message:
            "Artifact bucket/objectKey already registered for a different job."
        })
      }
      return existing.id
    }

    const sizeBytes =
      artifact.sizeBytes !== undefined ? toBigInt(artifact.sizeBytes) : null
    const visibility = resolveArtifactVisibility(artifact.kind)

    const created = await tx.artifact.create({
      data: {
        bucket: parsed.bucket,
        contentType: artifact.contentType ?? null,
        datasetId: job.datasetId ?? null,
        datasetVersionId: job.datasetVersionId ?? null,
        isImmutable: true,
        kind: artifact.kind,
        metadata: null,
        objectKey: parsed.objectKey,
        organizationId: job.organizationId,
        platformJobId: job.id,
        projectId: job.projectId,
        schemaVersion: artifact.schemaVersion ?? null,
        sha256: artifact.sha256 ?? null,
        sizeBytes,
        uri: artifact.uri,
        visibility
      }
    })
    return created.id
  }

  private get db(): BridgePrismaClient {
    return this.prisma as unknown as BridgePrismaClient
  }
}

function isKnownStatus(value: string): boolean {
  return (Object.values(PlatformJobStatus) as readonly string[]).includes(value)
}

function parseS3Uri(uri: string): { bucket: string; objectKey: string } | null {
  const match = PARSED_S3_URI.exec(uri)
  if (!match) return null
  return { bucket: match[1], objectKey: match[2] }
}

function toBigInt(value: bigint | number | string): bigint {
  if (typeof value === "bigint") return value
  if (typeof value === "string") return BigInt(value)
  return BigInt(Math.max(0, Math.floor(value)))
}

/**
 * Strips fields that may carry sensitive content before persisting them on
 * the JobEvent.payload column. Only redacted metadata with stable keys is
 * stored; the raw "message" and "computeRunId" fields are written into their
 * dedicated columns and are not duplicated here.
 */
function redactBridgePayload(
  input: BridgeIngestInput
): null | Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (typeof input.computeRunId === "string") {
    payload.computeRunId = input.computeRunId
  }
  const artifacts: readonly BridgeArtifactInput[] | undefined = input.artifacts
  if (artifacts !== undefined && artifacts.length > 0) {
    payload.artifactCount = artifacts.length
    payload.artifactKinds = artifacts.map(a => a.kind)
  }
  if (Object.keys(payload).length === 0) return null
  return payload
}

const ANALYZE_REPORT_KINDS: ReadonlySet<string> = new Set([
  "DATAFORGE_REPORT",
  "DECISION_REPORT"
])
const ANALYZE_MANIFEST_KINDS: ReadonlySet<string> = new Set([
  "RAW_MANIFEST",
  "VALIDATED_MANIFEST"
])

function hasMinimumAnalyzeArtifacts(
  artifacts: readonly { kind: string }[]
): boolean {
  const kinds = new Set(artifacts.map(artifact => artifact.kind))
  return (
    [...ANALYZE_REPORT_KINDS].some(kind => kinds.has(kind)) &&
    [...ANALYZE_MANIFEST_KINDS].some(kind => kinds.has(kind))
  )
}

const APPLY_PREPARED_KINDS: ReadonlySet<string> = new Set([
  "PREPARED_DATASET",
  "SYNTHETIC_DATASET"
])

function hasMinimumApplyArtifacts(
  artifacts: readonly { kind: string }[]
): boolean {
  return artifacts.some(artifact => APPLY_PREPARED_KINDS.has(artifact.kind))
}
