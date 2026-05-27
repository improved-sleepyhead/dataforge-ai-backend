import { ForbiddenException } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { PrismaService } from "../../prisma/prisma.service"
import { DatasetsModule } from "./datasets.module"
import { DatasetsService } from "./datasets.service"

import type {
  AuditEventRecord,
  DatasetRecord,
  DatasetVersionRecord,
  DatasetVersionWriteData,
  DatasetWriteData,
  MembershipRecord,
  OrganizationRecord,
  ProjectRecord,
  UserRecord
} from "../../prisma/prisma.service"

const adminUser: UserRecord = {
  email: "admin@example.test",
  id: "user_admin",
  name: "Admin User",
  password: "argon2id_hash",
  role: GlobalRole.ADMIN
}

const mlEngineerUser: UserRecord = {
  email: "engineer@example.test",
  id: "user_engineer",
  name: "Engineer User",
  password: "argon2id_hash",
  role: GlobalRole.ML_ENGINEER
}

const outsiderUser: UserRecord = {
  email: "outsider@example.test",
  id: "user_outsider",
  name: "Outsider User",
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

const project: ProjectRecord = {
  createdAt: "2026-05-25T00:00:00.000Z",
  createdByUserId: adminUser.id,
  description: "Banking fraud project",
  id: "project_1",
  name: "Fraud Project",
  organizationId: organization.id,
  policyVersion: "banking_strict_v1",
  riskProfile: "BANKING_STRICT",
  slug: "fraud-project",
  updatedAt: "2026-05-25T00:00:00.000Z"
}

describe("DatasetsModule integration", () => {
  let datasetsService: DatasetsService
  const datasets = new Map<string, DatasetRecord>()
  const memberships: MembershipRecord[] = []
  const auditEvents: AuditEventRecord[] = []

  const prisma = {
    auditEvent: {
      create: jest.fn(({ data }: { data: AuditEventRecord }) => {
        const event = { ...data, id: `audit_${auditEvents.length + 1}` }
        auditEvents.push(event)
        return Promise.resolve(event)
      })
    },
    dataset: {
      create: jest.fn(({ data }: { data: DatasetWriteData }) => {
        const dataset = {
          ...data,
          createdAt: "2026-05-25T00:00:00.000Z",
          id: `dataset_${datasets.size + 1}`,
          status: "ACTIVE",
          updatedAt: "2026-05-25T00:00:00.000Z"
        }
        datasets.set(dataset.id, dataset)
        return Promise.resolve(dataset)
      }),
      findMany: jest.fn(({ where }: { where: { projectId: string } }) => {
        return Promise.resolve(
          [...datasets.values()].filter(
            dataset => dataset.projectId === where.projectId
          )
        )
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(datasets.get(where.id) ?? null)
      })
    },
    datasetVersion: {
      create: jest.fn(({ data }: { data: DatasetVersionWriteData }) => {
        const version: DatasetVersionRecord = {
          ...data,
          createdAt: "2026-05-25T00:00:00.000Z",
          id: "dataset_version_1",
          updatedAt: "2026-05-25T00:00:00.000Z"
        }
        return Promise.resolve(version)
      }),
      findMany: jest.fn(() => Promise.resolve([]))
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        return Promise.resolve(
          memberships.filter(membership => matchesMembership(membership, where))
        )
      })
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(where.id === project.id ? project : null)
      })
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              app: { apiPrefix: "api/v1" },
              compute: {
                baseUrl: "http://compute.test",
                healthTimeoutMs: 5_000,
                jobTimeoutMs: 30_000,
                serviceIdentity: "dataforgeai-backend",
                signatureTtlSeconds: 300,
                signingSecret: "test-compute-secret"
              },
              objectStorage: {
                bucket: "dataforgeai-artifacts",
                region: "us-east-1",
                signedUrlTtlSeconds: 600
              }
            })
          ]
        }),
        DatasetsModule
      ]
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile()

    datasetsService = moduleRef.get(DatasetsService)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    datasets.clear()
    memberships.length = 0
    memberships.push(
      {
        id: "membership_project_engineer",
        organizationId: organization.id,
        projectId: project.id,
        role: GlobalRole.ML_ENGINEER,
        userId: mlEngineerUser.id
      },
      {
        id: "membership_org_admin",
        organizationId: organization.id,
        projectId: null,
        role: GlobalRole.ADMIN,
        userId: adminUser.id
      }
    )
    auditEvents.length = 0
  })

  it("creates a dataset scoped to a project and writes DATASET_CREATED audit", async () => {
    const dataset = await datasetsService.create(
      project.id,
      {
        description: "Tabular fraud dataset",
        domain: "fraud_detection",
        modalities: ["tabular", "text", "document_ocr"],
        name: "Fraud Detection Dataset",
        primaryTaskType: "classification",
        riskProfile: "BANKING_STRICT",
        targetLabel: "is_fraud"
      },
      toCurrentUser(mlEngineerUser)
    )

    expect(dataset).toMatchObject({
      createdByUserId: mlEngineerUser.id,
      description: "Tabular fraud dataset",
      domain: "fraud_detection",
      modalities: ["tabular", "text", "document_ocr"],
      name: "Fraud Detection Dataset",
      primaryTaskType: "classification",
      projectId: project.id,
      riskProfile: "BANKING_STRICT",
      slug: "fraud-detection-dataset",
      status: "ACTIVE",
      targetLabel: "is_fraud"
    })
    expect(auditEvents).toEqual([
      expect.objectContaining({
        actorUserId: mlEngineerUser.id,
        entityId: dataset.id,
        entityType: "Dataset",
        eventType: "DATASET_CREATED",
        organizationId: organization.id,
        projectId: project.id
      })
    ])
  })

  it("rejects dataset creation for a user without project membership", async () => {
    await expect(
      datasetsService.create(
        project.id,
        {
          modalities: ["tabular"],
          name: "Blocked Dataset",
          primaryTaskType: "classification"
        },
        toCurrentUser(outsiderUser)
      )
    ).rejects.toThrow(ForbiddenException)
  })
})

function toCurrentUser(user: UserRecord): CurrentUserPayload {
  return {
    email: user.email,
    id: user.id,
    name: user.name,
    role: user.role as GlobalRole
  }
}

function matchesMembership(
  membership: MembershipRecord,
  where: Record<string, unknown>
): boolean {
  if (where.userId && membership.userId !== where.userId) return false
  if (
    typeof where.projectId === "string" &&
    membership.projectId !== where.projectId
  ) {
    return false
  }
  if (
    typeof where.organizationId === "string" &&
    membership.organizationId !== where.organizationId
  ) {
    return false
  }
  if (where.projectId === null) return membership.projectId === null
  return true
}
