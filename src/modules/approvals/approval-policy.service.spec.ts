import { ForbiddenException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"

import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import type { EffectiveAccess } from "../projects/policies/project-workspace-permission.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import {
  APPROVAL_REQUIRED_ROLES,
  ApprovalPolicyService
} from "./approval-policy.service"

function buildAccess(
  permissions: readonly string[],
  roles: readonly GlobalRole[] = []
): EffectiveAccess {
  return {
    hasProjectAccess: roles.length > 0 || permissions.length > 0,
    permissions: [...permissions] as unknown as EffectiveAccess["permissions"],
    roles
  }
}

describe("ApprovalPolicyService", () => {
  let policy: ApprovalPolicyService
  // Service uses ProjectWorkspacePermissionService.hasPermission, but the
  // logic is independent of Prisma — we can construct it with a tiny stub.
  const permissionService = {
    hasPermission(access: EffectiveAccess, permission: string): boolean {
      return access.permissions.includes(permission as never)
    }
  } as unknown as ProjectWorkspacePermissionService

  beforeEach(() => {
    policy = new ApprovalPolicyService(permissionService)
  })

  describe("permissionForApproverRole", () => {
    it("maps RISK_OFFICER to APPROVAL_DECIDE_PRIVACY_RISK", () => {
      expect(
        policy.permissionForApproverRole(APPROVAL_REQUIRED_ROLES.RISK_OFFICER)
      ).toBe(ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK)
    })

    it("maps DATA_STEWARD/ADMIN to APPROVAL_DECIDE_DATA_QUALITY", () => {
      expect(
        policy.permissionForApproverRole(APPROVAL_REQUIRED_ROLES.DATA_STEWARD)
      ).toBe(ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY)
      expect(
        policy.permissionForApproverRole(APPROVAL_REQUIRED_ROLES.ADMIN)
      ).toBe(ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY)
    })

    it("defaults to privacy permission for unknown roles", () => {
      expect(policy.permissionForApproverRole(undefined)).toBe(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
      expect(policy.permissionForApproverRole("SOMETHING_NEW")).toBe(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    })
  })

  describe("assertCanRequestApproval", () => {
    it("throws APPROVAL_REQUEST_FORBIDDEN when user lacks approval:request", () => {
      expect(() =>
        policy.assertCanRequestApproval({
          requesterAccess: buildAccess([
            ProjectWorkspacePermission.PROJECT_VIEW
          ])
        })
      ).toThrow(ForbiddenException)
    })

    it("allows users with approval:request", () => {
      expect(() =>
        policy.assertCanRequestApproval({
          requesterAccess: buildAccess([
            ProjectWorkspacePermission.APPROVAL_REQUEST
          ])
        })
      ).not.toThrow()
    })
  })

  describe("assertCanDecide", () => {
    it("blocks deciders without the required permission", () => {
      let captured: ForbiddenException | undefined
      try {
        policy.assertCanDecide({
          approverRole: APPROVAL_REQUIRED_ROLES.RISK_OFFICER,
          decisionUserAccess: buildAccess([
            ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
          ]),
          decisionUserId: "user_decider",
          requestedByUserId: "user_other"
        })
      } catch (error) {
        captured = error as ForbiddenException
      }
      expect(captured).toBeInstanceOf(ForbiddenException)
      const response = captured?.getResponse() as { code?: string }
      expect(response?.code).toBe("APPROVAL_REQUIRED_ROLE_MISSING")
    })

    it("blocks self-decision on privacy-sensitive ActionPlans", () => {
      let captured: ForbiddenException | undefined
      try {
        policy.assertCanDecide({
          approverRole: APPROVAL_REQUIRED_ROLES.RISK_OFFICER,
          decisionUserAccess: buildAccess([
            ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
          ]),
          decisionUserId: "user_owner",
          requestedByUserId: "user_owner"
        })
      } catch (error) {
        captured = error as ForbiddenException
      }
      expect(captured).toBeInstanceOf(ForbiddenException)
      const response = captured?.getResponse() as { code?: string }
      expect(response?.code).toBe("APPROVAL_SELF_DECISION_FORBIDDEN")
    })

    it("permits self-decision on data-quality ActionPlans (ML_ENGINEER + DATA_STEWARD overlap)", () => {
      // Privacy-sensitive guard does NOT apply to DATA_STEWARD because the
      // hard policy only blocks self-decisions on privacy/PII reviews.
      expect(() =>
        policy.assertCanDecide({
          approverRole: APPROVAL_REQUIRED_ROLES.DATA_STEWARD,
          decisionUserAccess: buildAccess([
            ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
          ]),
          decisionUserId: "user_owner",
          requestedByUserId: "user_owner"
        })
      ).not.toThrow()
    })

    it("permits a different reviewer with the privacy permission", () => {
      expect(() =>
        policy.assertCanDecide({
          approverRole: APPROVAL_REQUIRED_ROLES.RISK_OFFICER,
          decisionUserAccess: buildAccess([
            ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
          ]),
          decisionUserId: "user_risk_officer",
          requestedByUserId: "user_owner"
        })
      ).not.toThrow()
    })
  })
})
