/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  CapabilitySnapshotRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ComputeServiceError } from "../compute/compute-errors"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { CapabilitiesService } from "./capabilities.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"

const project: ProjectRecord = {
  createdAt: "2026-05-28T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud",
  organizationId: ORG_ID,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "fraud",
  updatedAt: "2026-05-28T00:00:00.000Z"
}

function membership(
  userId: string,
  role: GlobalRole,
  scope: "project" | "org" = "project"
): MembershipRecord {
  return {
    createdAt: "2026-05-28T00:00:00.000Z",
    id: `m_${userId}_${role}`,
    organizationId: ORG_ID,
    projectId: scope === "project" ? PROJECT_ID : null,
    role,
    updatedAt: "2026-05-28T00:00:00.000Z",
    userId
  }
}

function user(role: GlobalRole, id = "user_eng"): CurrentUserPayload {
  return { email: `${id}@test`, id, name: id, role } as CurrentUserPayload
}

function buildPrismaStub(initial: {
  memberships?: MembershipRecord[]
  projects?: Map<string, ProjectRecord>
  snapshots?: CapabilitySnapshotRecord[]
}) {
  const state = {
    memberships: initial.memberships ?? [],
    projects: initial.projects ?? new Map([[project.id, project]]),
    snapshots: initial.snapshots ?? []
  }
  let nextId = 1
  return {
    state,
    capabilitySnapshot: {
      create: jest.fn(({ data }: { data: any }) => {
        const row: CapabilitySnapshotRecord = {
          ...data,
          createdAt: new Date(`2026-05-28T0${nextId}:00:00.000Z`).toISOString(),
          id: `cs_${nextId++}`
        }
        state.snapshots.push(row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(
        ({ where }: { where: { projectId: null | string } }) => {
          const rows = state.snapshots
            .filter(s => s.projectId === where.projectId)
            .sort((a, b) =>
              (b.createdAt as string).localeCompare(a.createdAt as string)
            )
          return Promise.resolve(rows[0] ?? null)
        }
      )
    },
    membership: {
      findMany: jest.fn(
        ({
          where
        }: {
          where: {
            organizationId?: string
            projectId?: null | string
            userId: string
          }
        }) => {
          return Promise.resolve(
            state.memberships.filter(m => {
              if (m.userId !== where.userId) return false
              if ("projectId" in where) {
                if (where.projectId === null) {
                  if (m.projectId !== null) return false
                } else if (where.projectId !== undefined) {
                  if (m.projectId !== where.projectId) return false
                }
              }
              if (
                where.organizationId !== undefined &&
                m.organizationId !== where.organizationId
              ) {
                return false
              }
              return true
            })
          )
        }
      )
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.projects.get(where.id) ?? null)
      )
    }
  }
}

function buildService(stub: ReturnType<typeof buildPrismaStub>) {
  const permissions = new ProjectWorkspacePermissionService(stub as never)
  const computeClient = {
    capabilities: jest.fn()
  }
  const service = new CapabilitiesService(
    computeClient as never,
    stub as never,
    permissions
  )
  return { computeClient, service }
}

describe("CapabilitiesService.syncForProject", () => {
  it("calls compute, redacts payload and persists CapabilitySnapshot", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_eng", GlobalRole.ML_ENGINEER)]
    })
    const { computeClient, service } = buildService(stub)
    computeClient.capabilities.mockResolvedValue({
      modalities: { tabular: "implemented", text: "proof" },
      authorization: "Bearer secret",
      service_version: "ml-2.0.1"
    })
    const snapshot = await service.syncForProject(
      PROJECT_ID,
      user(GlobalRole.ML_ENGINEER, "user_eng")
    )
    expect(snapshot.serviceVersion).toBe("ml-2.0.1")
    expect(snapshot.capabilities).toEqual({
      modalities: { tabular: "implemented", text: "proof" },
      service_version: "ml-2.0.1"
    })
    expect(stub.state.snapshots).toHaveLength(1)
  })

  it("propagates ComputeServiceError on Python unavailable", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_eng", GlobalRole.ML_ENGINEER)]
    })
    const { computeClient, service } = buildService(stub)
    computeClient.capabilities.mockRejectedValue(
      new ComputeServiceError({
        code: "COMPUTE_SERVICE_UNAVAILABLE",
        message: "upstream",
        retryable: true
      })
    )
    await expect(
      service.syncForProject(
        PROJECT_ID,
        user(GlobalRole.ML_ENGINEER, "user_eng")
      )
    ).rejects.toBeInstanceOf(ComputeServiceError)
    expect(stub.state.snapshots).toHaveLength(0)
  })

  it("forbids callers without capabilities:sync (VIEWER) - 404", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_viewer", GlobalRole.VIEWER)]
    })
    const { service } = buildService(stub)
    await expect(
      service.syncForProject(PROJECT_ID, user(GlobalRole.VIEWER, "user_viewer"))
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("returns 404 for outsiders", async () => {
    const stub = buildPrismaStub({ memberships: [] })
    const { service } = buildService(stub)
    await expect(
      service.syncForProject(
        PROJECT_ID,
        user(GlobalRole.ML_ENGINEER, "user_outsider")
      )
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})

describe("CapabilitiesService.getLatestForProject", () => {
  it("returns the most recent stored snapshot", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_eng", GlobalRole.ML_ENGINEER)],
      snapshots: [
        {
          capabilitiesJson: { modalities: { tabular: "implemented" } },
          createdAt: "2026-05-28T01:00:00.000Z",
          id: "cs_old",
          projectId: PROJECT_ID,
          source: "dataforgeai-ml-service"
        } as CapabilitySnapshotRecord,
        {
          capabilitiesJson: { modalities: { tabular: "pilot-ready" } },
          createdAt: "2026-05-28T02:00:00.000Z",
          id: "cs_new",
          projectId: PROJECT_ID,
          source: "dataforgeai-ml-service"
        } as CapabilitySnapshotRecord
      ]
    })
    const { service } = buildService(stub)
    const snap = await service.getLatestForProject(
      PROJECT_ID,
      user(GlobalRole.ML_ENGINEER, "user_eng")
    )
    expect(snap?.id).toBe("cs_new")
  })

  it("returns null when no sync has run yet", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_eng", GlobalRole.ML_ENGINEER)]
    })
    const { service } = buildService(stub)
    const snap = await service.getLatestForProject(
      PROJECT_ID,
      user(GlobalRole.ML_ENGINEER, "user_eng")
    )
    expect(snap).toBeNull()
  })

  it("returns 404 for outsiders", async () => {
    const stub = buildPrismaStub({ memberships: [] })
    const { service } = buildService(stub)
    await expect(
      service.getLatestForProject(
        PROJECT_ID,
        user(GlobalRole.ML_ENGINEER, "user_outsider")
      )
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})
