import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionActionsService } from "./dataset-version-actions.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import {
  ActionPlanWorkflowStatus,
  ApprovalPolicyKind,
  DatasetWorkflowPermissionService
} from "./policies/dataset-workflow-permission.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"

const projectRecord: ProjectRecord = {
  createdAt: "2026-05-26T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud Detection",
  organizationId: ORG_ID,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "fraud-detection",
  updatedAt: "2026-05-26T00:00:00.000Z"
}

const datasetRecord: DatasetRecord = {
  createdAt: "2026-05-26T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  domain: "fraud_detection",
  id: DATASET_ID,
  modalities: ["tabular"],
  name: "Transactions",
  primaryTaskType: "classification",
  projectId: PROJECT_ID,
  riskProfile: "MVP_SAFE",
  slug: "transactions",
  status: "ACTIVE",
  targetLabel: "is_fraud",
  updatedAt: "2026-05-26T00:00:00.000Z"
}

function buildVersion(
  overrides: Partial<DatasetVersionRecord> = {}
): DatasetVersionRecord {
  return {
    createdAt: "2026-05-26T00:00:00.000Z",
    createdByJobId: null,
    createdByUserId: "user_uploader",
    datasetId: DATASET_ID,
    decisionPolicyVersion: null,
    id: VERSION_ID,
    inputManifestHash: null,
    outputManifestHash: null,
    parentVersionId: null,
    policyVersion: null,
    sourceActionPlanId: null,
    state: DatasetVersionState.RAW,
    summary: null,
    updatedAt: "2026-05-26T00:00:00.000Z",
    versionName: "v1",
    ...overrides
  }
}

function membership(
  role: GlobalRole,
  overrides: Partial<MembershipRecord> = {}
): MembershipRecord {
  return {
    id: `m_${role}_${overrides.userId ?? "user"}`,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    role,
    userId: "user_caller",
    ...overrides
  }
}

interface PrismaStub {
  dataset: { findUnique: jest.Mock }
  datasetVersion: { findUnique: jest.Mock }
  membership: { findMany: jest.Mock }
  project: { findUnique: jest.Mock }
}

function createStub(): PrismaStub {
  return {
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? datasetRecord : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn()
    },
    membership: {
      findMany: jest.fn()
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? projectRecord : null)
      )
    }
  }
}

function createService(prisma: PrismaStub): DatasetVersionActionsService {
  const projectPermissions = new ProjectWorkspacePermissionService(
    prisma as unknown as ConstructorParameters<
      typeof ProjectWorkspacePermissionService
    >[0]
  )
  const workflowPermissions = new DatasetWorkflowPermissionService(
    projectPermissions
  )
  return new DatasetVersionActionsService(
    prisma as unknown as ConstructorParameters<
      typeof DatasetVersionActionsService
    >[0],
    projectPermissions,
    workflowPermissions
  )
}

const callerUser: CurrentUserPayload = {
  email: "ml@example.test",
  id: "user_caller",
  role: GlobalRole.ML_ENGINEER
}

describe("DatasetVersionActionsService", () => {
  let prisma: PrismaStub

  beforeEach(() => {
    prisma = createStub()
  })

  function withProjectMembership(role: GlobalRole, userId = "user_caller") {
    prisma.membership.findMany.mockImplementation(
      ({ where }: { where: Record<string, unknown> }) => {
        if (where.userId !== userId) return Promise.resolve([])
        if (where.projectId === null) return Promise.resolve([])
        return Promise.resolve([membership(role, { userId })])
      }
    )
  }

  it("returns canRunAnalyze=true and canCreateActionPlan=false for ML_ENGINEER on RAW", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(buildVersion())
    withProjectMembership(GlobalRole.ML_ENGINEER)
    const service = createService(prisma)

    const response = await service.getAvailableActions(VERSION_ID, callerUser)

    expect(response.datasetVersionId).toBe(VERSION_ID)
    expect(response.datasetId).toBe(DATASET_ID)
    expect(response.projectId).toBe(PROJECT_ID)
    expect(response.state).toBe(DatasetVersionState.RAW)
    expect(response.effectiveRoles).toEqual([GlobalRole.ML_ENGINEER])
    expect(response.availableActions.canRunAnalyze).toBe(true)
    expect(response.availableActions.canCreateActionPlan).toBe(false)
    expect(response.availableActions.canExecuteActionPlan).toBe(false)
    expect(response.availableActions.canApprovePrivacyRisk).toBe(false)
    expect(response.disabledReasons.canCreateActionPlan).toBeDefined()
  })

  it("VIEWER receives mutating actions=false with reasons on PROFILED", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(
      buildVersion({ state: DatasetVersionState.PROFILED })
    )
    withProjectMembership(GlobalRole.VIEWER)
    const service = createService(prisma)

    const viewerUser: CurrentUserPayload = {
      email: "viewer@example.test",
      id: "user_caller",
      role: GlobalRole.VIEWER
    }
    const response = await service.getAvailableActions(VERSION_ID, viewerUser)

    expect(response.availableActions.canRunAnalyze).toBe(false)
    expect(response.availableActions.canCreateActionPlan).toBe(false)
    expect(response.availableActions.canCreateExport).toBe(false)
    expect(response.availableActions.canPromoteVersion).toBe(false)
    expect(response.disabledReasons.canRunAnalyze).toBeDefined()
    expect(response.disabledReasons.canCreateExport).toBeDefined()
  })

  it("RISK_OFFICER reading PROFILED with PRIVACY_RISK ActionPlan can approve privacy", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(
      buildVersion({ state: DatasetVersionState.PROFILED })
    )
    withProjectMembership(GlobalRole.RISK_OFFICER)
    const service = createService(prisma)

    const riskUser: CurrentUserPayload = {
      email: "risk@example.test",
      id: "user_caller",
      role: GlobalRole.RISK_OFFICER
    }

    const response = await service.getAvailableActions(VERSION_ID, riskUser, {
      actionPlan: {
        approvalPolicy: ApprovalPolicyKind.PRIVACY_RISK,
        configHash: "hash_priv",
        createdByUserId: "user_other",
        id: "plan_priv",
        status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
      }
    })

    expect(response.availableActions.canApprovePrivacyRisk).toBe(true)
    expect(response.availableActions.canApproveDataQuality).toBe(false)
    expect(response.disabledReasons.canApprovePrivacyRisk).toBeUndefined()
  })

  it("REQUIRES_APPROVAL ActionPlan disables canExecuteActionPlan with reason", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(
      buildVersion({ state: DatasetVersionState.PROFILED })
    )
    withProjectMembership(GlobalRole.ML_ENGINEER)
    const service = createService(prisma)

    const response = await service.getAvailableActions(VERSION_ID, callerUser, {
      actionPlan: {
        approvalPolicy: ApprovalPolicyKind.DATA_QUALITY,
        configHash: "hash_q",
        createdByUserId: callerUser.id,
        id: "plan_q",
        status: ActionPlanWorkflowStatus.REQUIRES_APPROVAL
      }
    })

    expect(response.availableActions.canExecuteActionPlan).toBe(false)
    expect(response.disabledReasons.canExecuteActionPlan).toBeDefined()
    expect(response.disabledReasons.canExecuteActionPlan).toContain("approval")
  })

  it("response does not expose secrets, signatures, signed URLs or internal codes", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(buildVersion())
    withProjectMembership(GlobalRole.ML_ENGINEER)
    const service = createService(prisma)

    const response = await service.getAvailableActions(VERSION_ID, callerUser)
    const serialized = JSON.stringify(response)

    expect(serialized).not.toContain("X-DataForge-Signature")
    expect(serialized).not.toContain("Bearer ")
    expect(serialized).not.toContain("https://example/signed-url")
    expect(serialized).not.toContain("PERMISSION_DENIED")
    expect(serialized).not.toContain("HARD_BLOCKER_PRESENT")
    expect(response).not.toHaveProperty("secrets")
    expect(response).not.toHaveProperty("rawPolicy")
  })

  it("treats users without project membership as not-found", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(buildVersion())
    prisma.membership.findMany.mockResolvedValue([])
    const service = createService(prisma)

    await expect(
      service.getAvailableActions(VERSION_ID, callerUser)
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("throws NotFoundException for unknown version", async () => {
    prisma.datasetVersion.findUnique.mockResolvedValue(null)
    const service = createService(prisma)

    await expect(
      service.getAvailableActions("missing", callerUser)
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})
