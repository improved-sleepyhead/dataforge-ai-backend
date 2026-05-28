/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { AuditService } from "./audit.service"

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

function user(role: GlobalRole, id = "user_admin"): CurrentUserPayload {
  return { email: `${id}@test`, id, name: id, role } as CurrentUserPayload
}

function buildPrismaStub(initial: {
  audits?: AuditEventRecord[]
  memberships?: MembershipRecord[]
  projects?: Map<string, ProjectRecord>
}) {
  const state = {
    audits: initial.audits ?? [],
    memberships: initial.memberships ?? [],
    projects: initial.projects ?? new Map([[project.id, project]])
  }
  let nextId = 1
  const stub = {
    state,
    auditEvent: {
      create: jest.fn(({ data }: { data: any }) => {
        const row: AuditEventRecord = {
          ...data,
          createdAt: new Date(`2026-05-28T0${nextId}:00:00.000Z`).toISOString(),
          id: `audit_${nextId++}`
        }
        state.audits.push(row)
        return Promise.resolve(row)
      }),
      findMany: jest.fn(
        ({
          cursor,
          skip = 0,
          take = 100,
          where
        }: {
          cursor?: { id: string }
          skip?: number
          take?: number
          where: Record<string, unknown>
        }) => {
          let rows = [...state.audits].sort((a, b) =>
            (b.createdAt as string).localeCompare(a.createdAt as string)
          )
          rows = rows.filter(row =>
            Object.entries(where).every(
              ([key, value]) => (row as any)[key] === value
            )
          )
          if (cursor) {
            const idx = rows.findIndex(r => r.id === cursor.id)
            if (idx >= 0) rows = rows.slice(idx + skip)
          }
          return Promise.resolve(rows.slice(0, take))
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
  return stub
}

function buildService(stub: ReturnType<typeof buildPrismaStub>) {
  const permissions = new ProjectWorkspacePermissionService(stub as never)
  return new AuditService(stub as never, permissions)
}

describe("AuditService.append", () => {
  it("redacts metadata before persisting", async () => {
    const stub = buildPrismaStub({})
    const service = buildService(stub)
    await service.append({
      actorUserId: "user_a",
      entityId: "ent_1",
      entityType: "Artifact",
      eventType: "SIGNED_URL_ISSUED",
      metadata: {
        artifactId: "art_1",
        rawText: "leak",
        url: "https://bucket.s3/key?signature=secret"
      },
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      summary: "issued"
    })
    expect(stub.state.audits).toHaveLength(1)
    const stored = stub.state.audits[0]
    expect(stored.metadata).toEqual({
      artifactId: "art_1",
      url: "[redacted-url]"
    })
  })

  it("appendSystemAction stores actorUserId=null", async () => {
    const stub = buildPrismaStub({})
    const service = buildService(stub)
    await service.appendSystemAction({
      entityId: "job_1",
      entityType: "PlatformJob",
      eventType: "COMPUTE_JOB_COMPLETED",
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      summary: "system completion"
    })
    expect(stub.state.audits[0].actorUserId).toBeNull()
  })

  it("appendUserAction takes actorUserId from CurrentUserPayload", async () => {
    const stub = buildPrismaStub({})
    const service = buildService(stub)
    await service.appendUserAction(user(GlobalRole.ML_ENGINEER, "user_e"), {
      entityId: "ent_1",
      entityType: "Project",
      eventType: "PROJECT_CREATED",
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      summary: "created"
    })
    expect(stub.state.audits[0].actorUserId).toBe("user_e")
  })

  it("clamps long summary to 512 chars", async () => {
    const stub = buildPrismaStub({})
    const service = buildService(stub)
    await service.append({
      actorUserId: null,
      entityId: "ent_1",
      entityType: "Project",
      eventType: "PROJECT_CREATED",
      organizationId: ORG_ID,
      projectId: PROJECT_ID,
      summary: "x".repeat(2000)
    })
    expect(stub.state.audits[0].summary.length).toBeLessThanOrEqual(512)
  })
})

describe("AuditService.listForProject", () => {
  function setupAudits(stub: ReturnType<typeof buildPrismaStub>) {
    stub.state.audits.push(
      {
        actorUserId: "user_a",
        createdAt: "2026-05-28T03:00:00.000Z",
        entityId: "ent_a",
        entityType: "Project",
        eventType: "PROJECT_CREATED",
        id: "audit_a",
        metadata: null,
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        summary: "p"
      } as AuditEventRecord,
      {
        actorUserId: "user_b",
        createdAt: "2026-05-28T02:00:00.000Z",
        entityId: "ent_b",
        entityType: "Dataset",
        eventType: "DATASET_CREATED",
        id: "audit_b",
        metadata: null,
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        summary: "d"
      } as AuditEventRecord,
      {
        actorUserId: "user_c",
        createdAt: "2026-05-28T01:00:00.000Z",
        entityId: "ent_c",
        entityType: "Project",
        eventType: "PROJECT_CREATED",
        id: "audit_c",
        metadata: null,
        organizationId: ORG_ID,
        projectId: "project_other",
        summary: "outside"
      } as AuditEventRecord
    )
  }

  it("returns rows ordered by createdAt desc, scoped to the project", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_admin", GlobalRole.ADMIN)]
    })
    setupAudits(stub)
    const service = buildService(stub)
    const rows = await service.listForProject(
      PROJECT_ID,
      {},
      user(GlobalRole.ADMIN, "user_admin")
    )
    expect(rows.map(r => r.id)).toEqual(["audit_a", "audit_b"])
  })

  it("filters by eventType / entityType / entityId", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_admin", GlobalRole.ADMIN)]
    })
    setupAudits(stub)
    const service = buildService(stub)
    const rows = await service.listForProject(
      PROJECT_ID,
      { eventType: "DATASET_CREATED" },
      user(GlobalRole.ADMIN, "user_admin")
    )
    expect(rows.map(r => r.id)).toEqual(["audit_b"])
  })

  it("returns 404 for callers without audit:read_project (ML_ENGINEER does not have it)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_eng", GlobalRole.ML_ENGINEER)]
    })
    setupAudits(stub)
    const service = buildService(stub)
    await expect(
      service.listForProject(
        PROJECT_ID,
        {},
        user(GlobalRole.ML_ENGINEER, "user_eng")
      )
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("returns 404 for outsiders", async () => {
    const stub = buildPrismaStub({ memberships: [] })
    setupAudits(stub)
    const service = buildService(stub)
    await expect(
      service.listForProject(
        PROJECT_ID,
        {},
        user(GlobalRole.ADMIN, "user_outsider")
      )
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})
