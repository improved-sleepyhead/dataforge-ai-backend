import { ForbiddenException, Injectable } from "@nestjs/common"

import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import type { ProjectWorkspacePermissionName } from "../projects/policies/permissions.constants"
import type { EffectiveAccess } from "../projects/policies/project-workspace-permission.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"

/**
 * Stable error codes returned by approval policy checks. These are exposed to
 * the API layer through a ForbiddenException with the matching code so
 * frontends can surface a deterministic message.
 */
export type ApprovalPolicyErrorCode =
  | "APPROVAL_REQUIRED_ROLE_MISSING"
  | "APPROVAL_SELF_DECISION_FORBIDDEN"
  | "APPROVAL_REQUEST_FORBIDDEN"

/** Role keys understood by the approval policy. */
export const APPROVAL_REQUIRED_ROLES = {
  RISK_OFFICER: "RISK_OFFICER",
  DATA_STEWARD: "DATA_STEWARD",
  ADMIN: "ADMIN"
} as const

export type ApprovalRequiredRole =
  (typeof APPROVAL_REQUIRED_ROLES)[keyof typeof APPROVAL_REQUIRED_ROLES]

interface DecisionContext {
  /** Required reviewer role recorded on the ApprovalRequest. */
  approverRole: string
  /** Effective project workspace access for the deciding user. */
  decisionUserAccess: EffectiveAccess
  /** UserId of the deciding user. */
  decisionUserId: string
  /** UserId who originally created the linked ActionPlan. */
  actionPlanCreatedByUserId?: null | string
  /** UserId who originally created the request. */
  requestedByUserId: string
}

interface RequestContext {
  /** Effective project workspace access for the requesting user. */
  requesterAccess: EffectiveAccess
}

@Injectable()
export class ApprovalPolicyService {
  constructor(
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  /**
   * Maps the required reviewer role recorded on an ApprovalRequest to the
   * permission that authorises a final decision. Privacy/PII risks require
   * `approval:decide_privacy_risk`; data-quality plans require
   * `approval:decide_data_quality`. Unknown roles default to the privacy
   * permission so callers cannot escape review by mis-labelling the role.
   */
  permissionForApproverRole(
    role: string | null | undefined
  ): ProjectWorkspacePermissionName {
    switch ((role ?? "").toUpperCase()) {
      case APPROVAL_REQUIRED_ROLES.DATA_STEWARD:
        return ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      case APPROVAL_REQUIRED_ROLES.ADMIN:
        return ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      case APPROVAL_REQUIRED_ROLES.RISK_OFFICER:
        return ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      default:
        return ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
    }
  }

  /**
   * Returns true if the given approver role is privacy-sensitive (PII /
   * banking-strict). The ActionPlan author cannot self-approve such requests
   * even if their workspace role technically grants the permission.
   */
  isPrivacySensitiveRole(role: string | null | undefined): boolean {
    return (role ?? "").toUpperCase() === APPROVAL_REQUIRED_ROLES.RISK_OFFICER
  }

  /**
   * Asserts that the requester is allowed to file an approval request for the
   * action plan in the project. ML_ENGINEER, DATA_STEWARD and ADMIN have
   * `approval:request`; VIEWER/ANNOTATOR do not.
   */
  assertCanRequestApproval(input: RequestContext): void {
    if (
      !this.projectWorkspacePermissions.hasPermission(
        input.requesterAccess,
        ProjectWorkspacePermission.APPROVAL_REQUEST
      )
    ) {
      throw new ForbiddenException({
        code: "APPROVAL_REQUEST_FORBIDDEN" satisfies ApprovalPolicyErrorCode,
        message:
          "User lacks approval:request permission for the project workspace."
      })
    }
  }

  /**
   * Asserts that the deciding user has the reviewer permission required by
   * `approverRole` and is not the requester (when the request is privacy
   * sensitive). Throws ForbiddenException with stable codes so controllers can
   * map them to a deterministic API error.
   */
  assertCanDecide(input: DecisionContext): void {
    const requiredPermission = this.permissionForApproverRole(
      input.approverRole
    )
    if (
      !this.projectWorkspacePermissions.hasPermission(
        input.decisionUserAccess,
        requiredPermission
      )
    ) {
      throw new ForbiddenException({
        code: "APPROVAL_REQUIRED_ROLE_MISSING" satisfies ApprovalPolicyErrorCode,
        message: `User lacks ${requiredPermission} permission for ${input.approverRole} approval.`
      })
    }

    if (
      this.isPrivacySensitiveRole(input.approverRole) &&
      (input.decisionUserId === input.requestedByUserId ||
        input.decisionUserId === input.actionPlanCreatedByUserId)
    ) {
      throw new ForbiddenException({
        code: "APPROVAL_SELF_DECISION_FORBIDDEN" satisfies ApprovalPolicyErrorCode,
        message:
          "Privacy-sensitive ActionPlan cannot be approved by its requester or author."
      })
    }
  }
}
