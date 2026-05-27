import { ForbiddenException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import {
  type EffectiveAccess,
  ProjectWorkspacePermissionService
} from "../../projects/policies/project-workspace-permission.service"
import { effectivePermissionsForRoles } from "../../projects/policies/role-permissions.matrix"
import { DatasetVersionState } from "../dataset-version-state-machine"
import {
  ActionPlanWorkflowStatus,
  ApprovalPolicyKind,
  DatasetWorkflowPermissionService,
  WorkflowGate,
  type DatasetWorkflowDecisionInput
} from "./dataset-workflow-permission.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"

function userOf(role: GlobalRole, id = `user_${role}`): CurrentUserPayload {
  return { email: `${id}@example.test`, id, role }
}

function accessForRoles(...roles: GlobalRole[]): EffectiveAccess {
  return {
    hasProjectAccess: roles.length > 0,
    permissions: effectivePermissionsForRoles(roles),
    roles
  }
}

function buildInput(
  overrides: Partial<DatasetWorkflowDecisionInput> = {}
): DatasetWorkflowDecisionInput {
  return {
    access: accessForRoles(GlobalRole.ML_ENGINEER),
    context: {
      datasetId: DATASET_ID,
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      version: { state: DatasetVersionState.RAW, versionId: VERSION_ID }
    },
    user: userOf(GlobalRole.ML_ENGINEER),
    ...overrides
  }
}

function createService(): DatasetWorkflowPermissionService {
  // Reuses ProjectWorkspacePermissionService.hasPermission — pure logic, no
  // PrismaService is needed for these tests.
  const projectPermissions = new ProjectWorkspacePermissionService(
    null as unknown as ConstructorParameters<
      typeof ProjectWorkspacePermissionService
    >[0]
  )
  return new DatasetWorkflowPermissionService(projectPermissions)
}

describe("DatasetWorkflowPermissionService", () => {
  let service: DatasetWorkflowPermissionService

  beforeEach(() => {
    service = createService()
  })

  describe("RAW DatasetVersion analyze", () => {
    it.each([
      GlobalRole.ML_ENGINEER,
      GlobalRole.DATA_STEWARD,
      GlobalRole.ADMIN
    ])("%s can run analyze on RAW", role => {
      const decision = service.canRunAnalyze(
        buildInput({ access: accessForRoles(role), user: userOf(role) })
      )
      expect(decision.allowed).toBe(true)
    })

    it.each([GlobalRole.VIEWER, GlobalRole.ANNOTATOR])(
      "%s cannot run analyze on RAW",
      role => {
        const decision = service.canRunAnalyze(
          buildInput({ access: accessForRoles(role), user: userOf(role) })
        )
        expect(decision.allowed).toBe(false)
        expect(decision.reason).toBe(WorkflowGate.PERMISSION_DENIED)
      }
    )

    it("RISK_OFFICER cannot run analyze (read-only over privacy)", () => {
      const decision = service.canRunAnalyze(
        buildInput({
          access: accessForRoles(GlobalRole.RISK_OFFICER),
          user: userOf(GlobalRole.RISK_OFFICER)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.PERMISSION_DENIED)
    })

    it("denies analyze on terminal versions", () => {
      const decision = service.canRunAnalyze(
        buildInput({
          context: {
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            version: {
              state: DatasetVersionState.EXPORTED,
              versionId: VERSION_ID
            }
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.VERSION_TERMINAL)
    })
  })

  describe("ActionPlan preview and execute", () => {
    it("PROFILED dataset allows ActionPlan preview for ML_ENGINEER", () => {
      const decision = service.canPreviewActionPlan(
        buildInput({
          context: {
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            version: {
              state: DatasetVersionState.PROFILED,
              versionId: VERSION_ID
            }
          }
        })
      )
      expect(decision.allowed).toBe(true)
    })

    it("blocks execute when ActionPlan is REQUIRES_APPROVAL", () => {
      const decision = service.canExecuteActionPlan(
        buildInput({
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              configHash: "hash_1",
              id: "plan_1",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.ACTION_PLAN_NOT_APPROVED)
    })

    it("allows execute when ActionPlan is APPROVED with matching configHash", () => {
      const decision = service.canExecuteActionPlan(
        buildInput({
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              approvedConfigHash: "hash_1",
              configHash: "hash_1",
              id: "plan_1",
              status: ActionPlanWorkflowStatus.APPROVED
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(true)
    })

    it("invalidates execute when configHash changed after approval", () => {
      const decision = service.canExecuteActionPlan(
        buildInput({
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              approvedConfigHash: "hash_old",
              configHash: "hash_new",
              id: "plan_1",
              status: ActionPlanWorkflowStatus.APPROVED
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.CONFIG_HASH_INVALIDATED)
    })

    it("allows execute for safe ActionPlan in DRAFT (no approval policy)", () => {
      const decision = service.canExecuteActionPlan(
        buildInput({
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.NONE,
              configHash: "hash_1",
              id: "plan_safe",
              status: ActionPlanWorkflowStatus.DRAFT
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(true)
    })
  })

  describe("approvals", () => {
    it("RISK_OFFICER approves PRIVACY_RISK ActionPlan", () => {
      const decision = service.canApprovePrivacyRisk(
        buildInput({
          access: accessForRoles(GlobalRole.RISK_OFFICER),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.PRIVACY_RISK,
              configHash: "hash_priv",
              createdByUserId: "user_other",
              id: "plan_priv",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.RISK_OFFICER)
        })
      )
      expect(decision.allowed).toBe(true)
    })

    it("ML_ENGINEER cannot approve PRIVACY_RISK ActionPlan", () => {
      const decision = service.canApprovePrivacyRisk(
        buildInput({
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.PRIVACY_RISK,
              configHash: "hash_priv",
              createdByUserId: "user_other",
              id: "plan_priv",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.APPROVER_ROLE_MISSING)
    })

    it("DATA_STEWARD approves DATA_QUALITY ActionPlan", () => {
      const decision = service.canApproveDataQuality(
        buildInput({
          access: accessForRoles(GlobalRole.DATA_STEWARD),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              configHash: "hash_q",
              createdByUserId: "user_other",
              id: "plan_q",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.DATA_STEWARD)
        })
      )
      expect(decision.allowed).toBe(true)
    })

    it("VIEWER cannot approve DATA_QUALITY", () => {
      const decision = service.canApproveDataQuality(
        buildInput({
          access: accessForRoles(GlobalRole.VIEWER),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              configHash: "hash_q",
              createdByUserId: "user_other",
              id: "plan_q",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.VIEWER)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.APPROVER_ROLE_MISSING)
    })

    it("ADMIN cannot approve PRIVACY_RISK ActionPlan", () => {
      const decision = service.canApprovePrivacyRisk(
        buildInput({
          access: accessForRoles(GlobalRole.ADMIN),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.PRIVACY_RISK,
              configHash: "hash_priv",
              createdByUserId: "user_other",
              id: "plan_priv",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.ADMIN)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.APPROVER_ROLE_MISSING)
    })

    it("blocks self-approval even when role matches", () => {
      const author = userOf(GlobalRole.DATA_STEWARD, "user_steward_self")
      const decision = service.canApproveDataQuality(
        buildInput({
          access: accessForRoles(GlobalRole.DATA_STEWARD),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              configHash: "hash_q",
              createdByUserId: author.id,
              id: "plan_q",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: author
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.SELF_APPROVAL_NOT_ALLOWED)
    })
  })

  describe("hard blockers", () => {
    it("ADMIN cannot override a hard blocker on execute", () => {
      const decision = service.canExecuteActionPlan(
        buildInput({
          access: accessForRoles(GlobalRole.ADMIN),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.NONE,
              configHash: "hash_x",
              hardBlockerPresent: true,
              id: "plan_blocked",
              status: ActionPlanWorkflowStatus.APPROVED
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.ADMIN)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.HARD_BLOCKER_PRESENT)
    })

    it("ADMIN cannot override a hard blocker on promote", () => {
      const decision = service.canPromoteVersion(
        buildInput({
          access: accessForRoles(GlobalRole.ADMIN),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.NONE,
              configHash: "hash_x",
              hardBlockerPresent: true,
              id: "plan_blocked",
              status: ActionPlanWorkflowStatus.APPROVED
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            validationGatesPassed: true,
            version: {
              state: DatasetVersionState.APPROVED,
              versionId: VERSION_ID
            }
          },
          user: userOf(GlobalRole.ADMIN)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.HARD_BLOCKER_PRESENT)
    })
  })

  describe("promotion and export gates", () => {
    it("blocks promote when validation gates have not passed", () => {
      const decision = service.canPromoteVersion(
        buildInput({
          context: {
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            validationGatesPassed: false,
            version: {
              state: DatasetVersionState.APPROVED,
              versionId: VERSION_ID
            }
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.PROMOTION_NOT_ELIGIBLE)
    })

    it("allows export only on TRAINING_READY versions", () => {
      const trainingReady = service.canCreateExport(
        buildInput({
          context: {
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            version: {
              state: DatasetVersionState.TRAINING_READY,
              versionId: VERSION_ID
            }
          }
        })
      )
      expect(trainingReady.allowed).toBe(true)

      const candidate = service.canCreateExport(
        buildInput({
          context: {
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID,
            version: {
              state: DatasetVersionState.CANDIDATE,
              versionId: VERSION_ID
            }
          }
        })
      )
      expect(candidate.allowed).toBe(false)
      expect(candidate.reason).toBe(WorkflowGate.EXPORT_NOT_ELIGIBLE)
    })
  })

  describe("restricted artifacts", () => {
    it("RISK_OFFICER can view PRIVACY_RESTRICTED artifacts", () => {
      const decision = service.canViewRestrictedArtifacts(
        buildInput({
          access: accessForRoles(GlobalRole.RISK_OFFICER),
          context: {
            artifact: { visibility: "PRIVACY_RESTRICTED" },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.RISK_OFFICER)
        })
      )
      expect(decision.allowed).toBe(true)
    })

    it("ML_ENGINEER cannot view PRIVACY_RESTRICTED artifacts", () => {
      const decision = service.canViewRestrictedArtifacts(
        buildInput({
          context: {
            artifact: { visibility: "PRIVACY_RESTRICTED" },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.PERMISSION_DENIED)
    })

    it("user routes never expose SYSTEM_INTERNAL even to ADMIN", () => {
      const decision = service.canViewRestrictedArtifacts(
        buildInput({
          access: accessForRoles(GlobalRole.ADMIN),
          context: {
            artifact: { visibility: "SYSTEM_INTERNAL" },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          },
          user: userOf(GlobalRole.ADMIN)
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.PERMISSION_DENIED)
    })
  })

  describe("upload and report gates", () => {
    it("ML_ENGINEER can upload to dataset", () => {
      const decision = service.canUploadToDataset(buildInput())
      expect(decision.allowed).toBe(true)
    })

    it("ANNOTATOR cannot upload to dataset", () => {
      const decision = service.canUploadToDataset(
        buildInput({
          access: accessForRoles(GlobalRole.ANNOTATOR),
          user: userOf(GlobalRole.ANNOTATOR)
        })
      )
      expect(decision.allowed).toBe(false)
    })

    it("VIEWER reads safe summaries", () => {
      const decision = service.canReadSafeReport(
        buildInput({
          access: accessForRoles(GlobalRole.VIEWER),
          user: userOf(GlobalRole.VIEWER)
        })
      )
      expect(decision.allowed).toBe(true)
    })
  })

  describe("multi-role behavior", () => {
    it("union roles do NOT grant privacy-risk approval", () => {
      const decision = service.canApprovePrivacyRisk(
        buildInput({
          access: accessForRoles(
            GlobalRole.ML_ENGINEER,
            GlobalRole.DATA_STEWARD
          ),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.PRIVACY_RISK,
              configHash: "hash_priv",
              createdByUserId: "user_other",
              id: "plan_priv",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toBe(WorkflowGate.APPROVER_ROLE_MISSING)
    })

    it("ML_ENGINEER + DATA_STEWARD can approve own data-quality plans of others", () => {
      const decision = service.canApproveDataQuality(
        buildInput({
          access: accessForRoles(
            GlobalRole.ML_ENGINEER,
            GlobalRole.DATA_STEWARD
          ),
          context: {
            actionPlan: {
              approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
              configHash: "hash_q",
              createdByUserId: "user_other",
              id: "plan_q",
              status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
            },
            datasetId: DATASET_ID,
            organizationId: ORG_ID,
            projectId: PROJECT_ID
          }
        })
      )
      expect(decision.allowed).toBe(true)
    })
  })

  describe("assertAllowed", () => {
    it("throws ForbiddenException with stable code on deny", () => {
      const denied = {
        allowed: false as const,
        message: "no permission",
        reason: WorkflowGate.PERMISSION_DENIED
      }
      expect(() => service.assertAllowed(denied)).toThrow(ForbiddenException)
    })

    it("does nothing on allow", () => {
      expect(() => service.assertAllowed({ allowed: true })).not.toThrow()
    })

    it("service-level call without controller guard still returns FORBIDDEN", () => {
      // Simulates a workflow service calling assertAllowed directly with a
      // user lacking project access. Even without the JWT/Roles guard, the
      // workflow check denies the action.
      const denied = service.canRunAnalyze(
        buildInput({
          access: accessForRoles(GlobalRole.VIEWER),
          user: userOf(GlobalRole.VIEWER)
        })
      )
      expect(() => service.assertAllowed(denied)).toThrow(ForbiddenException)
    })
  })
})
