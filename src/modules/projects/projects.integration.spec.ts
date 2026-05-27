import type { INestApplication } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { Test } from "@nestjs/testing"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import { PrismaService } from "../../prisma/prisma.service"

import type {
  AuditEventRecord,
  MembershipRecord,
  OrganizationRecord,
  ProjectRecord,
  UserRecord
} from "../../prisma/prisma.service"

type SuperTestTarget = Parameters<typeof request>[0]

interface ProjectResponseBody {
  id: string
}

const adminUser: UserRecord = {
  email: "admin@example.test",
  id: "user_admin",
  name: "Admin User",
  password: "argon2id_hash",
  role: GlobalRole.ADMIN
}
const memberUser: UserRecord = {
  email: "member@example.test",
  id: "user_member",
  name: "Member User",
  password: "argon2id_hash",
  role: GlobalRole.ML_ENGINEER
}
const otherUser: UserRecord = {
  email: "other@example.test",
  id: "user_other",
  name: "Other User",
  password: "argon2id_hash",
  role: GlobalRole.ML_ENGINEER
}
const organization: OrganizationRecord = {
  createdAt: "2026-05-25T00:00:00.000Z",
  id: "org_1",
  name: "Acme Data",
  slug: "acme-data",
  updatedAt: "2026-05-25T00:00:00.000Z"
}
const existingProject: ProjectRecord = {
  createdAt: "2026-05-25T00:00:00.000Z",
  createdByUserId: memberUser.id,
  description: "Visible to member",
  id: "project_visible",
  name: "Visible Project",
  organizationId: organization.id,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "visible-project",
  updatedAt: "2026-05-25T00:00:00.000Z"
}
const hiddenProject: ProjectRecord = {
  ...existingProject,
  createdByUserId: otherUser.id,
  description: "Hidden from member",
  id: "project_hidden",
  name: "Hidden Project",
  slug: "hidden-project"
}

describe("ProjectsModule integration", () => {
  let app: INestApplication | undefined
  let jwtService: JwtService
  const projects = new Map<string, ProjectRecord>()
  const memberships: MembershipRecord[] = []
  const auditEvents: AuditEventRecord[] = []

  const getServer = (): SuperTestTarget => {
    if (!app) throw new Error("Nest application was not initialized")
    return app.getHttpServer() as unknown as SuperTestTarget
  }

  const prisma = {
    auditEvent: {
      create: jest.fn(({ data }: { data: AuditEventRecord }) => {
        const event = { ...data, id: `audit_${auditEvents.length + 1}` }
        auditEvents.push(event)
        return Promise.resolve(event)
      })
    },
    membership: {
      create: jest.fn(({ data }: { data: MembershipRecord }) => {
        const membership = {
          ...data,
          id: `membership_${memberships.length + 1}`
        }
        memberships.push(membership)
        return Promise.resolve(membership)
      }),
      count: jest.fn(),
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        return Promise.resolve(
          memberships.filter(membership => matchesMembership(membership, where))
        )
      })
    },
    organization: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(
          where.id === organization.id ? organization : null
        )
      }),
      update: jest.fn()
    },
    project: {
      create: jest.fn(({ data }: { data: ProjectRecord }) => {
        const project = {
          ...data,
          createdAt: "2026-05-25T00:00:00.000Z",
          id: `project_${projects.size + 1}`,
          updatedAt: "2026-05-25T00:00:00.000Z"
        }
        projects.set(project.id, project)
        return Promise.resolve(project)
      }),
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const { ids, organizationIds } = readProjectWhere(where)
        return Promise.resolve(
          [...projects.values()].filter(
            project =>
              ids.includes(project.id) ||
              organizationIds.includes(project.organizationId)
          )
        )
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(projects.get(where.id) ?? null)
      }),
      update: jest.fn()
    },
    user: {
      create: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(({ where }: { where: { id?: string } }) => {
        return Promise.resolve(
          [adminUser, memberUser, otherUser].find(
            user => user.id === where.id
          ) ?? null
        )
      }),
      update: jest.fn()
    }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/dataforgeai"
    process.env.JWT_SECRET = "test-jwt-secret"

    const { AppModule } = await import("src/app.module")
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile()

    app = moduleRef.createNestApplication()
    app.setGlobalPrefix("api/v1")
    await app.init()

    jwtService = moduleRef.get(JwtService)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    projects.clear()
    projects.set(existingProject.id, existingProject)
    projects.set(hiddenProject.id, hiddenProject)
    memberships.length = 0
    memberships.push(
      {
        id: "membership_org_admin",
        organizationId: organization.id,
        projectId: null,
        role: GlobalRole.ADMIN,
        userId: adminUser.id
      },
      {
        id: "membership_project_member",
        organizationId: organization.id,
        projectId: existingProject.id,
        role: GlobalRole.ML_ENGINEER,
        userId: memberUser.id
      },
      {
        id: "membership_project_other",
        organizationId: organization.id,
        projectId: hiddenProject.id,
        role: GlobalRole.ML_ENGINEER,
        userId: otherUser.id
      }
    )
    auditEvents.length = 0
  })

  afterAll(async () => {
    await app?.close()
    delete process.env.JWT_SECRET
    delete process.env.DATABASE_URL
  })

  it("creates a project with policy fields and PROJECT_CREATED audit event", async () => {
    const token = jwtService.sign({ id: adminUser.id })

    const response = await request(getServer())
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({
        description: "Banking fraud project",
        name: "Fraud Detection",
        organizationId: organization.id,
        policyVersion: "banking_strict_v1",
        riskProfile: "BANKING_STRICT",
        slug: "fraud-detection"
      })
      .expect(201)

    const projectBody = response.body as unknown as ProjectResponseBody

    expect(response.body).toMatchObject({
      createdByUserId: adminUser.id,
      description: "Banking fraud project",
      name: "Fraud Detection",
      organizationId: organization.id,
      policyVersion: "banking_strict_v1",
      riskProfile: "BANKING_STRICT",
      slug: "fraud-detection"
    })
    expect(response.body).not.toHaveProperty("organization")
    expect(response.body).not.toHaveProperty("memberships")
    expect(auditEvents).toHaveLength(1)
    expect(auditEvents[0]).toMatchObject({
      actorUserId: adminUser.id,
      entityId: projectBody.id,
      entityType: "Project",
      eventType: "PROJECT_CREATED",
      organizationId: organization.id,
      projectId: projectBody.id
    })
  })

  it("lists organization-level projects inherited from org membership", async () => {
    const token = jwtService.sign({ id: adminUser.id })

    const response = await request(getServer())
      .get("/api/v1/projects")
      .set("Authorization", `Bearer ${token}`)
      .expect(200)

    expect(response.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: existingProject.id }),
        expect.objectContaining({ id: hiddenProject.id })
      ])
    )
  })

  it("lists only projects scoped by project membership", async () => {
    const token = jwtService.sign({ id: memberUser.id })

    const response = await request(getServer())
      .get("/api/v1/projects")
      .set("Authorization", `Bearer ${token}`)
      .expect(200)

    expect(response.body).toEqual([
      expect.objectContaining({
        id: existingProject.id,
        name: existingProject.name,
        slug: existingProject.slug
      })
    ])
    expect(response.body).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: hiddenProject.id })
      ])
    )
  })
})

function matchesMembership(
  membership: MembershipRecord,
  where: Record<string, unknown>
): boolean {
  if (where.userId && membership.userId !== where.userId) return false
  if (
    typeof where.organizationId === "string" &&
    membership.organizationId !== where.organizationId
  ) {
    return false
  }
  if (typeof where.projectId === "string") {
    return membership.projectId === where.projectId
  }
  if (isRecord(where.projectId) && Array.isArray(where.projectId.in)) {
    return where.projectId.in.includes(membership.projectId)
  }
  if (
    isRecord(where.projectId) &&
    "not" in where.projectId &&
    where.projectId.not === null
  ) {
    return membership.projectId !== null
  }
  if (where.projectId === null) return membership.projectId === null
  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function readProjectWhere(where: Record<string, unknown>): {
  ids: string[]
  organizationIds: string[]
} {
  const ids = new Set<string>()
  const organizationIds = new Set<string>()
  const clauses = Array.isArray(where.OR) ? where.OR : [where]
  for (const clause of clauses) {
    if (!isRecord(clause)) continue
    for (const id of readInIds(clause.id)) ids.add(id)
    for (const id of readInIds(clause.organizationId)) organizationIds.add(id)
  }
  return { ids: [...ids], organizationIds: [...organizationIds] }
}

function readInIds(value: unknown): string[] {
  if (!isRecord(value)) return []
  const candidate = value.in
  return Array.isArray(candidate)
    ? candidate.filter((item): item is string => typeof item === "string")
    : []
}
