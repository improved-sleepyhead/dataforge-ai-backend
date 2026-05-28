import { createHash } from "node:crypto"

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  ActionPlanRecordRecord,
  ActionPlanRecordWriteData,
  ApprovalDecisionRecord,
  ApprovalRequestRecord,
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  PlatformJobRecord,
  PlatformJobWriteData,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ApprovalStatus } from "../approvals/approval-state-machine"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { ObjectStorageService } from "../artifacts/object-storage.service"
import { ComputeClientService } from "../compute/compute-client.service"
import { ComputeServiceError } from "../compute/compute-errors"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import {
  ActionPlanWorkflowStatus,
  ApprovalPolicyKind,
  type ActionPlanContext
} from "../datasets/policies/dataset-workflow-permission.service"
import { JobEventService } from "../jobs/job-event.service"
import { PlatformJobStatus } from "../jobs/job-state-machine"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import {
  ActionPlanPolicyService,
  type DecisionReportRecommendationSet,
  type ResolvedRecommendation
} from "./action-plan-policy.service"
import {
  ActionPlanStatus,
  assertActionPlanTransition
} from "./action-plan-state-machine"
import type { ActionPlanDto } from "./dto/action-plan.dto"
import type { ExecuteActionPlanResponseDto } from "./dto/execute-action-plan-response.dto"
import type { ExecuteActionPlanDto } from "./dto/execute-action-plan.dto"
import type { PreviewActionPlanRequestDto } from "./dto/preview-action-plan.dto"

const ACTION_PLAN_PREVIEW_AUDIT_EVENT = "ACTION_PLAN_PREVIEWED"
const ACTION_PLAN_EXECUTED_EVENT = "ACTION_PLAN_EXECUTED"
const PREVIEW_JOB_TYPE = "PREVIEW_ACTION_PLAN"
const APPLY_JOB_TYPE = "APPLY_SELECTED_ACTIONS"
const ACTIVE_JOB_STATUSES: string[] = [
  PlatformJobStatus.QUEUED,
  PlatformJobStatus.RUNNING,
  PlatformJobStatus.CANCELLING
]
const PREVIEWABLE_VERSION_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.PROFILED,
  DatasetVersionState.REVIEW_REQUIRED
])

const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"
const ACTION_PLAN_ARTIFACT_KIND = "ACTION_PLAN"
const DECISION_REPORT_KIND = "DECISION_REPORT"

interface ApprovalExecutionContext {
  configHash: string
  decidedAtIso: string
  decidedByUserId: string
  decisionId: string
  policyVersion: string
  requestId: string
}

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
  approvalDecision: {
    findUnique(args: {
      where: { id: string }
    }): Promise<ApprovalDecisionRecord | null>
  }
  approvalRequest: {
    findUnique(args: {
      where: { id: string }
    }): Promise<ApprovalRequestRecord | null>
    update(args: {
      data: Partial<ApprovalRequestRecord>
      where: { id: string }
    }): Promise<ApprovalRequestRecord>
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
      where:
        | { id: string }
        | { bucket_objectKey: { bucket: string; objectKey: string } }
    }): Promise<ActionPlanArtifactRow | null>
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
        actionPlanId?: string
        jobType: string
        status?: { in: string[] }
      }
    }): Promise<PlatformJobRecord | null>
    findUnique(args: {
      where: {
        projectId_idempotencyKey?: {
          idempotencyKey: string
          projectId: string
        }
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
  private readonly logger = new Logger(ActionPlansService.name)

  constructor(
    private readonly artifactScopeValidator: ArtifactScopeValidator,
    private readonly computeClient: ComputeClientService,
    private readonly configService: ConfigService,
    private readonly jobEventService: JobEventService,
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

    const { job, record } = await this.db.$transaction(async tx => {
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
          if (previous.approvalRequestId) {
            const request = await tx.approvalRequest.findUnique({
              where: { id: previous.approvalRequestId }
            })
            if (
              request &&
              (request.status as ApprovalStatus) === ApprovalStatus.PENDING
            ) {
              await tx.approvalRequest.update({
                data: { status: ApprovalStatus.CANCELLED },
                where: { id: request.id }
              })
            }
          }
        }
      }

      const artifact = await this.registerActionPlanArtifact(tx, {
        configHash,
        dataset,
        project,
        resolved,
        riskProfile,
        targetVersionName: dto.targetVersionName ?? null,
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

      const job = await tx.platformJob.create({
        data: {
          actionPlanId: record.id,
          datasetId: dataset.id,
          datasetVersionId: version.id,
          jobType: PREVIEW_JOB_TYPE,
          organizationId: project.organizationId,
          projectId: project.id,
          requestPayloadSummary: {
            configHash,
            policyVersion,
            recommendationCount: resolved.length,
            riskProfile
          },
          requestedByUserId: currentUser.id,
          status: PlatformJobStatus.QUEUED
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
            jobId: job.id,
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

      return { job, record }
    })

    await this.jobEventService.appendInitialQueuedEvent(job.id)
    try {
      const dispatched = await this.computeClient.dispatchActionPlanPreview({
        callbackEndpoint: this.buildCallbackEndpoint(job.id),
        configHash,
        datasetId: dataset.id,
        datasetVersionId: version.id,
        organizationId: project.organizationId,
        platformJobId: job.id,
        policyVersion,
        projectId: project.id,
        riskProfile,
        selectedRecommendationIds: resolved.map(r => r.id)
      })
      await this.jobEventService.append({
        message: "ActionPlan preview dispatched to compute",
        platformJobId: job.id,
        stage: "ACTION_PLAN_PREVIEW_STARTED",
        status: PlatformJobStatus.RUNNING
      })
      await this.db.platformJob.update({
        data: { computeRunId: dispatched.compute_run_id },
        where: { id: job.id }
      })
    } catch (error) {
      const errorCode =
        error instanceof ComputeServiceError ? error.code : "COMPUTE_JOB_FAILED"
      const retryable =
        error instanceof ComputeServiceError ? error.retryable : false
      this.logger.warn(
        `ActionPlan preview dispatch for plan ${record.id} job ${job.id} failed with ${errorCode}`
      )
      await this.markJobFailed(job.id, errorCode, retryable)
      await this.db.actionPlanRecord.update({
        data: { status: ActionPlanStatus.FAILED },
        where: { id: record.id }
      })
      throw error
    }

    return mapToDto(record)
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

  /**
   * Execute an ActionPlan via signed APPLY_SELECTED_ACTIONS dispatch (PRD §3.7).
   *
   * Pre-conditions enforced here:
   *   - ActionPlanRecord exists and caller has project workspace access;
   *   - DatasetWorkflowPermissionService.canExecuteActionPlan grants
   *     `action_plan:execute_safe`, requires APPROVED state for plans that
   *     require approval, or DRAFT/APPROVED for safe plans, and verifies the
   *     stored configHash still matches the approved one;
   *   - dataset version is in PROFILED or REVIEW_REQUIRED (the same states
   *     that allow preview), source DatasetVersion is never mutated;
   *   - if approval was required, a PENDING approval is rejected with stable
   *     ACTION_PLAN_REQUIRES_APPROVAL.
   *
   * Flow:
   *   1. dedup against any active APPLY_SELECTED_ACTIONS job for this plan;
   *   2. honor optional idempotencyKey scoped to the project;
   *   3. create PlatformJob(jobType=APPLY_SELECTED_ACTIONS, status=QUEUED)
   *      linked to the plan and dataset version;
   *   4. transition ActionPlan to RUNNING via the action-plan state machine;
   *   5. dispatch signed apply request (with approval context when present);
   *   6. on success move job to RUNNING with stage=APPLY_STARTED;
   *   7. on dispatch failure mark job FAILED, ActionPlan FAILED.
   *
   * Backend never mutates the source DatasetVersion. The CANDIDATE
   * DatasetVersion is created later by JobBridgeIngestService when Python
   * reports COMPLETED with PREPARED_DATASET artifacts.
   */
  async execute(
    actionPlanId: string,
    options: ExecuteActionPlanDto,
    currentUser: CurrentUserPayload
  ): Promise<ExecuteActionPlanResponseDto> {
    const plan = await this.db.actionPlanRecord.findUnique({
      where: { id: actionPlanId }
    })
    if (!plan) throw new NotFoundException("ActionPlan not found")

    const project = await this.db.project.findUnique({
      where: { id: plan.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const dataset = await this.db.dataset.findUnique({
      where: { id: plan.datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")

    const version = await this.db.datasetVersion.findUnique({
      where: { id: plan.sourceDatasetVersionId }
    })
    if (!version) throw new NotFoundException("Source DatasetVersion not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("ActionPlan not found")
    }

    // Resolve approval decision (if any) to feed both the workflow gate and
    // the compute payload. PENDING means "requires approval not granted yet"
    // and is rejected with the stable code from PRD §13 / steering 04.
    const approvalContext = await this.resolveApprovalContext(plan)
    const approvalRequest = plan.approvalRequestId
      ? await this.db.approvalRequest.findUnique({
          where: { id: plan.approvalRequestId }
        })
      : null
    if (
      plan.requiresApproval &&
      (plan.status as ActionPlanStatus) ===
        ActionPlanStatus.REQUIRES_APPROVAL &&
      !approvalContext
    ) {
      throw new ConflictException({
        code: "ACTION_PLAN_REQUIRES_APPROVAL",
        message: "ActionPlan requires an approved decision before execution."
      })
    }

    const planContext: ActionPlanContext = {
      approvalPolicy: this.mapApprovalPolicy(plan),
      // Surface the recorded approval configHash so the workflow gate can
      // detect drift (PRD §3.6 — config change invalidates approval).
      approvedConfigHash:
        approvalContext?.configHash ?? approvalRequest?.configHash ?? undefined,
      configHash: plan.configHash,
      hardBlockerPresent: false,
      id: plan.id,
      status: plan.status as unknown as ActionPlanWorkflowStatus
    }
    const decision = this.datasetWorkflowPermissions.canExecuteActionPlan({
      access,
      context: {
        actionPlan: planContext,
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

    // Idempotency: explicit key wins; otherwise dedup any active job for the plan.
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
          actionPlanId: plan.id,
          alreadyActive: true,
          jobId: existing.id,
          jobType: APPLY_JOB_TYPE,
          status: existing.status
        }
      }
    }
    const active = await this.db.platformJob.findFirst({
      where: {
        actionPlanId: plan.id,
        jobType: APPLY_JOB_TYPE,
        status: { in: ACTIVE_JOB_STATUSES }
      }
    })
    if (active) {
      return {
        actionPlanId: plan.id,
        alreadyActive: true,
        jobId: active.id,
        jobType: APPLY_JOB_TYPE,
        status: active.status
      }
    }

    // ActionPlan artifact must exist and remain immutable; we already created
    // it during preview. Re-load via id so we have the bucket/objectKey/uri.
    const actionPlanArtifact = await this.db.artifact.findUnique({
      where: { id: plan.actionPlanArtifactId }
    })
    if (!actionPlanArtifact) {
      throw new NotFoundException("ActionPlan artifact missing")
    }

    const job = await this.db.platformJob.create({
      data: {
        actionPlanId: plan.id,
        datasetId: dataset.id,
        datasetVersionId: version.id,
        idempotencyKey: options.idempotencyKey ?? null,
        jobType: APPLY_JOB_TYPE,
        organizationId: project.organizationId,
        projectId: project.id,
        requestPayloadSummary: {
          approvalDecisionId: approvalContext?.decisionId ?? null,
          approvalRequestId: approvalContext?.requestId ?? null,
          configHash: plan.configHash,
          policyVersion: plan.policyVersion,
          recommendationCount: plan.selectedRecommendationIds.length
        },
        requestedByUserId: currentUser.id,
        status: PlatformJobStatus.QUEUED
      }
    })
    await this.jobEventService.appendInitialQueuedEvent(job.id)

    // Move ActionPlan into RUNNING via state machine. This happens before
    // dispatch so a successful HTTP call from compute lands on a job that
    // already references a RUNNING ActionPlan.
    try {
      assertActionPlanTransition(
        plan.status as ActionPlanStatus,
        ActionPlanStatus.RUNNING
      )
    } catch (error) {
      // Defensive: workflow gate already validated this above. If we reach
      // here, the plan moved between checks (race). Fail the freshly created
      // job and surface a CONFLICT so the caller can retry.
      await this.markJobFailed(job.id, "ACTION_PLAN_STATE_CONFLICT", false)
      throw new ConflictException({
        code: "ACTION_PLAN_STATE_CONFLICT",
        message: (error as Error).message
      })
    }
    await this.db.actionPlanRecord.update({
      data: { status: ActionPlanStatus.RUNNING },
      where: { id: plan.id }
    })

    try {
      const dispatched = await this.computeClient.dispatchApplySelectedActions({
        actionPlanArtifact: {
          artifactId: actionPlanArtifact.id,
          kind: actionPlanArtifact.kind,
          schemaVersion: actionPlanArtifact.schemaVersion ?? undefined,
          sha256: actionPlanArtifact.sha256 ?? undefined,
          uri: actionPlanArtifact.uri
        },
        approval: approvalContext
          ? {
              approvalDecisionId: approvalContext.decisionId,
              approvalPolicyVersion: approvalContext.policyVersion,
              approvalRequestId: approvalContext.requestId,
              approvedAtIso: approvalContext.decidedAtIso,
              approvedByUserId: approvalContext.decidedByUserId
            }
          : undefined,
        callbackEndpoint: this.buildCallbackEndpoint(job.id),
        configHash: plan.configHash,
        datasetId: dataset.id,
        datasetVersionId: version.id,
        organizationId: project.organizationId,
        platformJobId: job.id,
        policyVersion: plan.policyVersion,
        projectId: project.id,
        riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE
      })

      await this.jobEventService.append({
        message: "ActionPlan apply dispatched to compute",
        platformJobId: job.id,
        stage: "APPLY_STARTED",
        status: PlatformJobStatus.RUNNING
      })
      await this.db.platformJob.update({
        data: { computeRunId: dispatched.compute_run_id },
        where: { id: job.id }
      })

      await this.db.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: plan.id,
          entityType: "ActionPlanRecord",
          eventType: ACTION_PLAN_EXECUTED_EVENT,
          metadata: {
            approvalDecisionId: approvalContext?.decisionId ?? null,
            configHash: plan.configHash,
            jobId: job.id,
            policyVersion: plan.policyVersion
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `ActionPlan ${plan.id} execution dispatched as job ${job.id}`
        }
      })

      return {
        actionPlanId: plan.id,
        alreadyActive: false,
        jobId: job.id,
        jobType: APPLY_JOB_TYPE,
        status: PlatformJobStatus.RUNNING
      }
    } catch (error) {
      const errorCode =
        error instanceof ComputeServiceError ? error.code : "COMPUTE_JOB_FAILED"
      const retryable =
        error instanceof ComputeServiceError ? error.retryable : false
      this.logger.warn(
        `Apply dispatch for action plan ${plan.id} job ${job.id} failed with ${errorCode}`
      )
      await this.markJobFailed(job.id, errorCode, retryable)
      // Roll the ActionPlan to FAILED so the workflow does not stay in RUNNING.
      await this.db.actionPlanRecord.update({
        data: { status: ActionPlanStatus.FAILED },
        where: { id: plan.id }
      })
      throw error
    }
  }

  private async resolveApprovalContext(
    plan: ActionPlanRecordRecord
  ): Promise<ApprovalExecutionContext | undefined> {
    if (!plan.approvalRequestId) return undefined
    const request = await this.db.approvalRequest.findUnique({
      where: { id: plan.approvalRequestId }
    })
    if (!request) return undefined
    if ((request.status as ApprovalStatus) !== ApprovalStatus.APPROVED) {
      return undefined
    }
    if (request.configHash !== plan.configHash) return undefined
    if (!request.decidedDecisionId) return undefined

    const decision = await this.db.approvalDecision.findUnique({
      where: { id: request.decidedDecisionId }
    })
    if (!decision) return undefined
    if (decision.configHash !== plan.configHash) return undefined
    if ((decision.decision as ApprovalStatus) !== ApprovalStatus.APPROVED) {
      return undefined
    }

    return {
      configHash: request.configHash,
      decidedAtIso: toIsoString(decision.createdAt),
      decidedByUserId: decision.decidedByUserId,
      decisionId: decision.id,
      policyVersion: decision.policyVersion,
      requestId: request.id
    }
  }

  private mapApprovalPolicy(plan: ActionPlanRecordRecord): ApprovalPolicyKind {
    if (!plan.requiresApproval) return ApprovalPolicyKind.NONE
    const role = plan.requiredApproverRole?.toUpperCase() ?? ""
    if (role === "RISK_OFFICER") return ApprovalPolicyKind.PRIVACY_RISK
    return ApprovalPolicyKind.DATA_QUALITY
  }

  private async markJobFailed(
    jobId: string,
    errorCode: string,
    retryable: boolean
  ): Promise<void> {
    await this.jobEventService.append({
      message: "Compute dispatch failed",
      platformJobId: jobId,
      stage: "DISPATCH_FAILED",
      status: PlatformJobStatus.FAILED
    })
    await this.db.platformJob.update({
      data: { errorCode, errorMessage: "Compute dispatch failed", retryable },
      where: { id: jobId }
    })
  }

  private buildCallbackEndpoint(jobId: string): string {
    const apiPrefix =
      this.configService.get<string>("app.apiPrefix") ?? "api/v1"
    return `internal://backend/${apiPrefix}/internal/jobs/${jobId}/events`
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
      riskProfile: string
      targetVersionName: null | string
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

    const body = buildActionPlanArtifactPayload({
      configHash: input.configHash,
      datasetId: input.dataset.id,
      policyVersion: input.project.policyVersion ?? DEFAULT_POLICY_VERSION,
      projectId: input.project.id,
      recommendations: input.resolved,
      riskProfile: input.riskProfile,
      sourceDatasetVersionId: input.version.id,
      targetVersionName: input.targetVersionName
    })
    const sha256 = createHash("sha256").update(body).digest("hex")
    await this.objectStorageService.putObject({
      body,
      bucket,
      contentType: "application/json",
      objectKey
    })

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
        sha256,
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

function buildActionPlanArtifactPayload(input: {
  configHash: string
  datasetId: string
  policyVersion: string
  projectId: string
  recommendations: readonly ResolvedRecommendation[]
  riskProfile: string
  sourceDatasetVersionId: string
  targetVersionName: null | string
}): string {
  return JSON.stringify(
    {
      action_plan_schema_version: "action_plan.v1",
      config_hash: input.configHash,
      dataset_id: input.datasetId,
      policy: {
        policy_version: input.policyVersion,
        risk_profile: input.riskProfile
      },
      project_id: input.projectId,
      selected_recommendations: input.recommendations.map(recommendation => ({
        action_kind: recommendation.kind,
        method_id: recommendation.methodId,
        recommendation_id: recommendation.id
      })),
      source_dataset_version_id: input.sourceDatasetVersionId,
      target_version_name: input.targetVersionName
    },
    null,
    2
  )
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
