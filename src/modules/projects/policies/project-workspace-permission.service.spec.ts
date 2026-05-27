import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  MembershipRecord,
  ProjectRecord
} from "../../../prisma/prisma.service"
import { ProjectWorkspacePermission } from "./permissions.constants"
import { ProjectWorkspacePermissionService } from "./project-workspace-permission.service"

interface PrismaStub {
  membership: {
    findMany: jest.Mock
  }
  project: {
    findUnique: jest.Mock
  }
}

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const OTHER_PROJECT_ID = "project_other"

const fraudProject: ProjectRecord = {
  createdAt: "2026-05-25T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud Detection",
  organizationId: ORG_ID,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "fraud-detection",
  updatedAt: "2026-05-25T00:00:00.000Z"
}

function createService(prismaStub: PrismaStub): {
  prisma: PrismaStub
  service: ProjectWorkspacePermissionService
} {
  const service = new ProjectWorkspacePermissionService(
    prismaStub as unknown as ConstructorParameters<
      typeof ProjectWorkspacePermissionService
    >[0]
  )
  return { prisma: prismaStub, service }
}

function membership(
  role: GlobalRole,
  overrides: Partial<MembershipRecord> = {}
): MembershipRecord {
  return {
    id: `m_${role}_${overrides.projectId ?? "scope"}_${overrides.userId ?? "user"}`,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    role,
    userId: "user_member",
    ...overrides
  }
}

const memberUser: CurrentUserPayload = {
  email: "ml@example.test",
  id: "user_member",
  role: GlobalRole.ML_ENGINEER
}

describe("ProjectWorkspacePermissionService", () => {
  let prisma: PrismaStub

  beforeEach(() => {
    prisma = {
      membership: {
        findMany: jest.fn()
      },
      project: {
        findUnique: jest.fn().mockResolvedValue(fraudProject)
      }
    }
  })

  it("returns ML_ENGINEER permissions for a user with project ML_ENGINEER membership", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.ML_ENGINEER)
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(access.hasProjectAccess).toBe(true)
    expect(access.roles).toEqual([GlobalRole.ML_ENGINEER])
    expect(access.permissions).toEqual(
      expect.arrayContaining([
        ProjectWorkspacePermission.DATASET_ANALYZE,
        ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE
      ])
    )
    expect(access.permissions).not.toContain(
      ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
    )
    expect(access.permissions).not.toContain(
      ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
    )
  })

  it("unions permissions for users with multiple roles in one project", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.ML_ENGINEER),
      membership(GlobalRole.DATA_STEWARD)
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(access.roles).toEqual([
      GlobalRole.DATA_STEWARD,
      GlobalRole.ML_ENGINEER
    ])
    expect(access.permissions).toEqual(
      expect.arrayContaining([
        ProjectWorkspacePermission.DATASET_ANALYZE,
        ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
        ProjectWorkspacePermission.VERSION_REJECT
      ])
    )
    expect(access.permissions).not.toContain(
      ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
    )
  })

  it("includes organization-level memberships across the same organization", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.ADMIN, { id: "m_org_admin", projectId: null })
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(access.roles).toEqual([GlobalRole.ADMIN])
    expect(access.permissions).toEqual(
      expect.arrayContaining([
        ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS,
        ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      ])
    )
  })

  it("returns no permissions for a user without memberships in the project", async () => {
    prisma.membership.findMany.mockResolvedValue([])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(access.hasProjectAccess).toBe(false)
    expect(access.roles).toEqual([])
    expect(access.permissions).toEqual([])
  })

  it("VIEWER cannot mutate dataset workflow", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.VIEWER)
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    for (const forbidden of [
      ProjectWorkspacePermission.DATASET_CREATE,
      ProjectWorkspacePermission.DATASET_UPLOAD,
      ProjectWorkspacePermission.DATASET_ANALYZE,
      ProjectWorkspacePermission.ACTION_PLAN_PREVIEW,
      ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
      ProjectWorkspacePermission.VERSION_PROMOTE,
      ProjectWorkspacePermission.EXPORT_CREATE,
      ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
      ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK,
      ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED
    ]) {
      expect(service.hasPermission(access, forbidden)).toBe(false)
    }
  })

  it("ML_ENGINEER does not receive approval:decide_privacy_risk", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.ML_ENGINEER)
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(
      service.hasPermission(
        access,
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    ).toBe(false)
  })

  it("RISK_OFFICER can decide privacy-risk approvals but not run analysis", async () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.RISK_OFFICER)
    ])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(
      service.hasPermission(
        access,
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    ).toBe(true)
    expect(
      service.hasPermission(access, ProjectWorkspacePermission.DATASET_ANALYZE)
    ).toBe(false)
  })

  it("ignores memberships scoped to a different project", () => {
    prisma.membership.findMany.mockResolvedValue([
      membership(GlobalRole.ADMIN, { projectId: OTHER_PROJECT_ID })
    ])
    const { service } = createService(prisma)

    const access = service.computeEffectiveAccess(
      [membership(GlobalRole.ADMIN, { projectId: OTHER_PROJECT_ID })],
      PROJECT_ID
    )

    expect(access.hasProjectAccess).toBe(false)
    expect(access.roles).toEqual([])
    expect(access.permissions).toEqual([])
  })

  it("throws NotFoundException when the project does not exist", async () => {
    prisma.project.findUnique.mockResolvedValue(null)
    const { service } = createService(prisma)

    await expect(
      service.getEffectiveAccess(memberUser, {
        organizationId: ORG_ID,
        projectId: "missing"
      })
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("treats cross-organization context as not found to avoid leaks", async () => {
    prisma.project.findUnique.mockResolvedValue(fraudProject)
    const { service } = createService(prisma)

    await expect(
      service.getEffectiveAccess(memberUser, {
        organizationId: "other_org",
        projectId: PROJECT_ID
      })
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("hard blockers cannot be expressed as a permission, even for ADMIN", async () => {
    prisma.membership.findMany.mockResolvedValue([membership(GlobalRole.ADMIN)])
    const { service } = createService(prisma)

    const access = await service.getEffectiveAccess(memberUser, {
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })

    expect(access.permissions).not.toContain("hard_blocker:override")
    expect(access.permissions).not.toContain("approval:decide_privacy_risk")
  })

  it("supports computing effective access from preloaded memberships", () => {
    const { service } = createService(prisma)

    const access = service.computeEffectiveAccess(
      [
        membership(GlobalRole.DATA_STEWARD),
        membership(GlobalRole.ADMIN, { id: "m_org_admin", projectId: null })
      ],
      PROJECT_ID
    )

    expect(access.roles).toEqual([GlobalRole.ADMIN, GlobalRole.DATA_STEWARD])
    expect(access.permissions).toEqual(
      expect.arrayContaining([
        ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS,
        ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
        ProjectWorkspacePermission.VERSION_REJECT
      ])
    )
  })
})
