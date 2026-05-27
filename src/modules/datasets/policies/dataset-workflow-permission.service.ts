import { ForbiddenException, Injectable } from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import {
  type EffectiveAccess,
  ProjectWorkspacePermissionService
} from "../../projects/policies/project-workspace-permission.service"
import { ProjectWorkspacePermission } from "../../projects/policies/permissions.constants"
import { DatasetVersionState } from "../dataset-version-state-machine"

/** ActionPlan lifecycle states relevant to workflow gating. */
export enum ActionPlanWorkflowStatus {
  DRAFT = "DRAFT",
  REQUIRES_APPROVAL = "REQUIRES_APPROVAL",
  APPROVED = "APPROVED",
  RUNNING = "RUNNING",
  MATERIALIZED = "MATERIALIZED",
  REJECTED = "REJECTED",
  FAILED = "FAILED",
  CANCELLED = "CANCELLED",
  SUPERSEDED = "SUPERSEDED"
}

/** Approval policy needed for an ActionPlan / version transition. */
export enum ApprovalPolicyKind {
  /** No approval is required (safe action). */
  NONE = "NONE",
  /** Data-quality reviewer (`DATA_STEWARD` or `ADMIN`). */
  DATA_QUALITY = "DATA_QUALITY",
  /** Privacy / risk reviewer (`RISK_OFFICER`). */
  PRIVACY_RISK = "PRIVACY_RISK"
}

/** Stable workflow gate codes returned to the UI / used in audit metadata. */
export const WorkflowGate = {
  ACTION_PLAN_NOT_APPROVED: "ACTION_PLAN_NOT_APPROVED",
  ACTION_PLAN_NOT_EXECUTABLE: "ACTION_PLAN_NOT_EXECUTABLE",
  APPROVAL_NOT_PENDING: "APPROVAL_NOT_PENDING",
  APPROVER_ROLE_MISSING: "APPROVER_ROLE_MISSING",
  CONFIG_HASH_INVALIDATED: "CONFIG_HASH_INVALIDATED",
  EXPORT_NOT_ELIGIBLE: "EXPORT_NOT_ELIGIBLE",
  HARD_BLOCKER_PRESENT: "HARD_BLOCKER_PRESENT",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  PROMOTION_NOT_ELIGIBLE: "PROMOTION_NOT_ELIGIBLE",
  SELF_APPROVAL_NOT_ALLOWED: "SELF_APPROVAL_NOT_ALLOWED",
  VERSION_STATE_CONFLICT: "VERSION_STATE_CONFLICT",
  VERSION_TERMINAL: "VERSION_TERMINAL"
} as const

export type WorkflowGateCode = (typeof WorkflowGate)[keyof typeof WorkflowGate]

export interface DatasetVersionContext {
  /** Current state machine state. */
  state: DatasetVersionState
  /** Dataset version id (used for self-approval checks and audit metadata). */
  versionId: string
  /** User who created the version. Used for self-approval prevention. */
  createdByUserId?: string
}

export interface ActionPlanContext {
  id: string
  status: ActionPlanWorkflowStatus
  /** Approval policy that gates execution of this ActionPlan. */
  approvalPolicy: ApprovalPolicyKind
  /** Hash of the materialized config; changing it invalidates approvals. */
  configHash: string
  /** Hash recorded at approval time. Mismatch invalidates approval. */
  approvedConfigHash?: null | string
  /** Author of the plan; cannot self-approve. */
  createdByUserId?: string
  /** When true, hard blocker exists and no role can override. */
  hardBlockerPresent?: boolean
}

export interface ArtifactWorkflowContext {
  visibility: ArtifactVisibilityKind
}

export type ArtifactVisibilityKind =
  | "PRIVACY_RESTRICTED"
  | "PUBLIC_WITHIN_PROJECT"
  | "RESTRICTED"
  | "SYSTEM_INTERNAL"

export interface DatasetWorkflowContext {
  organizationId: string
  projectId: string
  datasetId: string
  version?: DatasetVersionContext
  actionPlan?: ActionPlanContext
  artifact?: ArtifactWorkflowContext
  /** Validation gates required to promote to TRAINING_READY. */
  validationGatesPassed?: boolean
}

export interface DatasetWorkflowDecision {
  allowed: boolean
  /** Stable code for the gate that denied the action; undefined when allowed. */
  reason?: WorkflowGateCode
  /** Human readable reason for the UI; undefined when allowed. */
  message?: string
}

export interface DatasetWorkflowDecisionInput<TUser = CurrentUserPayload> {
  user: TUser
  access: EffectiveAccess
  context: DatasetWorkflowContext
}

const TERMINAL_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.REJECTED,
  DatasetVersionState.SUPERSEDED,
  DatasetVersionState.FAILED,
  DatasetVersionState.ARCHIVED,
  DatasetVersionState.EXPORTED
])

const ANALYZE_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.RAW,
  DatasetVersionState.PROFILED
])

const ACTION_PLAN_PREVIEW_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.PROFILED,
  DatasetVersionState.REVIEW_REQUIRED
])

const PROMOTABLE_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.APPROVED,
  DatasetVersionState.REVIEW_REQUIRED
])

const REJECT_OR_SUPERSEDE_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.PROFILED,
  DatasetVersionState.CANDIDATE,
  DatasetVersionState.VALIDATING,
  DatasetVersionState.VALIDATION_FAILED,
  DatasetVersionState.REVIEW_REQUIRED,
  DatasetVersionState.APPROVED
])

/**
 * DatasetWorkflowPermissionService combines project-scoped RBAC with the
 * DatasetVersion state machine, ActionPlan status and approval policy to
 * return per-action allow/deny decisions for the dataset workflow.
 *
 * This service is the single decision point used by upload, analyze,
 * action-plan, approval, promote/reject and export services. Controllers
 * should also use it (or `assertAllowed`) for fast-fail; service-level checks
 * here are the safety net that protects internal calls bypassing controller
 * guards.
 *
 * Hard blockers are non-overridable: ADMIN and any other role get `denied`
 * when `hardBlockerPresent` is true, even if their permission set otherwise
 * allows the action. This is intentional and aligned with PRD §9.2.1.
 */
@Injectable()
export class DatasetWorkflowPermissionService {
  constructor(
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  /**
   * Resolves effective project access for the user and returns the same
   * shape `EffectiveAccess` the workflow checks consume. Inputs that already
   * have `access` should pass it directly to the action helpers.
   */
  async resolveAccess(
    user: CurrentUserPayload,
    organizationId: string,
    projectId: string
  ): Promise<EffectiveAccess> {
    return this.projectWorkspacePermissions.getEffectiveAccess(user, {
      organizationId,
      projectId
    })
  }

  canUploadToDataset(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.requirePermission(
      input,
      ProjectWorkspacePermission.DATASET_UPLOAD
    )
  }

  canCompleteUploadSession(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.requirePermission(
      input,
      ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE
    )
  }

  canRunAnalyze(input: DatasetWorkflowDecisionInput): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.DATASET_ANALYZE
    )
    if (!permission.allowed) return permission

    const stateGate = this.requireVersionState(input, ANALYZE_STATES)
    if (!stateGate.allowed) return stateGate

    return allow()
  }

  canReadSafeReport(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.requirePermission(
      input,
      ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT
    )
  }

  canViewRestrictedArtifacts(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED
    )
    if (!permission.allowed) return permission

    const visibility = input.context.artifact?.visibility
    if (visibility === "SYSTEM_INTERNAL") {
      // SYSTEM_INTERNAL is reserved for system/admin paths only.
      // Even RISK_OFFICER does not see system internals through user routes.
      return deny(
        WorkflowGate.PERMISSION_DENIED,
        "Artifact is reserved for internal system access."
      )
    }
    return allow()
  }

  canPreviewActionPlan(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.ACTION_PLAN_PREVIEW
    )
    if (!permission.allowed) return permission

    const stateGate = this.requireVersionState(
      input,
      ACTION_PLAN_PREVIEW_STATES
    )
    if (!stateGate.allowed) return stateGate
    return allow()
  }

  canExecuteActionPlan(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE
    )
    if (!permission.allowed) return permission

    const plan = input.context.actionPlan
    if (!plan) {
      return deny(
        WorkflowGate.ACTION_PLAN_NOT_EXECUTABLE,
        "ActionPlan context is required to execute."
      )
    }
    if (plan.hardBlockerPresent) return hardBlockerDenied()

    if (plan.status === ActionPlanWorkflowStatus.RUNNING) {
      return deny(
        WorkflowGate.ACTION_PLAN_NOT_EXECUTABLE,
        "ActionPlan is already running."
      )
    }

    if (
      plan.status === ActionPlanWorkflowStatus.MATERIALIZED ||
      plan.status === ActionPlanWorkflowStatus.REJECTED ||
      plan.status === ActionPlanWorkflowStatus.FAILED ||
      plan.status === ActionPlanWorkflowStatus.CANCELLED ||
      plan.status === ActionPlanWorkflowStatus.SUPERSEDED
    ) {
      return deny(
        WorkflowGate.ACTION_PLAN_NOT_EXECUTABLE,
        `ActionPlan is in terminal status ${plan.status}.`
      )
    }

    if (plan.approvalPolicy === ApprovalPolicyKind.NONE) {
      // Safe action: DRAFT or APPROVED are both executable.
      if (
        plan.status === ActionPlanWorkflowStatus.DRAFT ||
        plan.status === ActionPlanWorkflowStatus.APPROVED
      ) {
        return allow()
      }
      return deny(
        WorkflowGate.ACTION_PLAN_NOT_EXECUTABLE,
        `ActionPlan status ${plan.status} is not executable.`
      )
    }

    if (plan.status !== ActionPlanWorkflowStatus.APPROVED) {
      return deny(
        WorkflowGate.ACTION_PLAN_NOT_APPROVED,
        "ActionPlan requires approval before execution."
      )
    }

    if (
      plan.approvedConfigHash &&
      plan.approvedConfigHash !== plan.configHash
    ) {
      return deny(
        WorkflowGate.CONFIG_HASH_INVALIDATED,
        "ActionPlan configuration changed; previous approval is no longer valid."
      )
    }

    return allow()
  }

  canRequestApproval(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.requirePermission(
      input,
      ProjectWorkspacePermission.APPROVAL_REQUEST
    )
  }

  canApproveDataQuality(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.canApproveActionPlan(
      input,
      ApprovalPolicyKind.DATA_QUALITY,
      ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
    )
  }

  canApprovePrivacyRisk(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.canApproveActionPlan(
      input,
      ApprovalPolicyKind.PRIVACY_RISK,
      ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
    )
  }

  canRejectActionPlan(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    return this.requirePermission(
      input,
      ProjectWorkspacePermission.ACTION_PLAN_REJECT
    )
  }

  canPromoteVersion(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.VERSION_PROMOTE
    )
    if (!permission.allowed) return permission

    const stateGate = this.requireVersionState(input, PROMOTABLE_STATES)
    if (!stateGate.allowed) return stateGate

    if (input.context.validationGatesPassed === false) {
      return deny(
        WorkflowGate.PROMOTION_NOT_ELIGIBLE,
        "Validation gates have not passed for this dataset version."
      )
    }
    if (input.context.actionPlan?.hardBlockerPresent) {
      return hardBlockerDenied()
    }
    return allow()
  }

  canRejectOrSupersedeVersion(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.VERSION_REJECT
    ).allowed
      ? allow()
      : this.requirePermission(
          input,
          ProjectWorkspacePermission.VERSION_SUPERSEDE
        )
    if (!permission.allowed) return permission

    return this.requireVersionState(input, REJECT_OR_SUPERSEDE_STATES)
  }

  canCreateExport(
    input: DatasetWorkflowDecisionInput
  ): DatasetWorkflowDecision {
    const permission = this.requirePermission(
      input,
      ProjectWorkspacePermission.EXPORT_CREATE
    )
    if (!permission.allowed) return permission

    const state = input.context.version?.state
    if (state !== undefined && state !== DatasetVersionState.TRAINING_READY) {
      return deny(
        WorkflowGate.EXPORT_NOT_ELIGIBLE,
        "Only TRAINING_READY versions can be exported."
      )
    }
    if (input.context.actionPlan?.hardBlockerPresent) {
      return hardBlockerDenied()
    }
    return allow()
  }

  /**
   * Asserts the decision is allowed; raises ForbiddenException with the
   * stable workflow gate code in the error metadata otherwise. Service code
   * should use this helper rather than re-throwing manually so that the
   * gate code is consistent.
   */
  assertAllowed(decision: DatasetWorkflowDecision): void {
    if (decision.allowed) return
    throw new ForbiddenException({
      code: decision.reason ?? WorkflowGate.PERMISSION_DENIED,
      message: decision.message ?? "Action is not allowed for this user."
    })
  }

  private canApproveActionPlan(
    input: DatasetWorkflowDecisionInput,
    expectedPolicy: ApprovalPolicyKind,
    permission:
      | typeof ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      | typeof ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
  ): DatasetWorkflowDecision {
    if (!input.access.permissions.includes(permission)) {
      return deny(
        WorkflowGate.APPROVER_ROLE_MISSING,
        "User does not have the required approver role."
      )
    }

    const plan = input.context.actionPlan
    if (!plan) {
      return deny(
        WorkflowGate.APPROVAL_NOT_PENDING,
        "ActionPlan context is required for approval."
      )
    }
    if (plan.hardBlockerPresent) return hardBlockerDenied()
    if (plan.approvalPolicy !== expectedPolicy) {
      return deny(
        WorkflowGate.APPROVER_ROLE_MISSING,
        "ActionPlan requires a different approver policy."
      )
    }
    if (plan.status !== ActionPlanWorkflowStatus.REQUIRES_APPROVAL) {
      return deny(
        WorkflowGate.APPROVAL_NOT_PENDING,
        "ActionPlan is not awaiting approval."
      )
    }
    if (
      plan.createdByUserId !== undefined &&
      plan.createdByUserId === input.user.id
    ) {
      return deny(
        WorkflowGate.SELF_APPROVAL_NOT_ALLOWED,
        "Users cannot approve their own ActionPlan."
      )
    }
    return allow()
  }

  private requirePermission(
    input: DatasetWorkflowDecisionInput,
    permission: Parameters<
      ProjectWorkspacePermissionService["hasPermission"]
    >[1]
  ): DatasetWorkflowDecision {
    if (!input.access.hasProjectAccess) {
      return deny(
        WorkflowGate.PERMISSION_DENIED,
        "User has no membership in this project."
      )
    }
    if (
      !this.projectWorkspacePermissions.hasPermission(input.access, permission)
    ) {
      return deny(
        WorkflowGate.PERMISSION_DENIED,
        `Missing permission ${permission}.`
      )
    }
    return allow()
  }

  private requireVersionState(
    input: DatasetWorkflowDecisionInput,
    allowed: ReadonlySet<DatasetVersionState>
  ): DatasetWorkflowDecision {
    const state = input.context.version?.state
    if (state === undefined) {
      return deny(
        WorkflowGate.VERSION_STATE_CONFLICT,
        "Dataset version context is required."
      )
    }
    if (TERMINAL_STATES.has(state)) {
      return deny(
        WorkflowGate.VERSION_TERMINAL,
        `Dataset version is in terminal state ${state}.`
      )
    }
    if (!allowed.has(state)) {
      return deny(
        WorkflowGate.VERSION_STATE_CONFLICT,
        `Action is not allowed in state ${state}.`
      )
    }
    return allow()
  }
}

function allow(): DatasetWorkflowDecision {
  return { allowed: true }
}

function deny(
  reason: WorkflowGateCode,
  message: string
): DatasetWorkflowDecision {
  return { allowed: false, message, reason }
}

function hardBlockerDenied(): DatasetWorkflowDecision {
  return deny(
    WorkflowGate.HARD_BLOCKER_PRESENT,
    "Hard blocker is active and cannot be overridden."
  )
}
