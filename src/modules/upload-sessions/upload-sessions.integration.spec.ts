import {
  BadRequestException,
  ConflictException,
  ForbiddenException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventRecord,
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  DatasetVersionWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import {
  OBJECT_STORAGE_S3_CLIENT,
  ObjectStorageService,
  type S3LikeClient
} from "../artifacts/object-storage.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { UploadSessionsService } from "./upload-sessions.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const BUCKET = "dataforgeai-artifacts"
const SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

const project: ProjectRecord = {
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

const dataset: DatasetRecord = {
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

const memberUser: CurrentUserPayload = {
  email: "ml@example.test",
  id: "user_member",
  role: GlobalRole.ML_ENGINEER
}

const viewerUser: CurrentUserPayload = {
  email: "viewer@example.test",
  id: "user_viewer",
  role: GlobalRole.VIEWER
}

const memberMembership: MembershipRecord = {
  id: "m_member",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.ML_ENGINEER,
  userId: memberUser.id
}

const viewerMembership: MembershipRecord = {
  id: "m_viewer",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.VIEWER,
  userId: viewerUser.id
}

interface UploadSessionRow {
  clientSha256: null | string
  completedArtifactId: null | string
  completedAt: Date | null
  createdAt: Date
  datasetId: string
  expectedContentType: null | string
  expectedSizeBytes: bigint | null
  expiresAt: Date
  failureReason: null | string
  id: string
  requestedByUserId: string
  status: string
  targetBucket: string
  targetObjectKey: string
  updatedAt: Date
}

interface ArtifactRow {
  bucket: string
  contentType: null | string
  datasetId: null | string
  datasetVersionId: null | string
  id: string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  objectKey: string
  organizationId: string
  platformJobId: null | string
  projectId: string
  schemaVersion: null | string
  sha256: null | string
  sizeBytes: bigint | null
  uri: string
  visibility: string
}

describe("UploadSessionsModule integration", () => {
  let service: UploadSessionsService
  const sessions = new Map<string, UploadSessionRow>()
  const artifacts = new Map<string, ArtifactRow>()
  const memberships: MembershipRecord[] = []
  const versions = new Map<string, DatasetVersionRecord>()
  const audits: AuditEventRecord[] = []

  const fakeS3: jest.Mocked<S3LikeClient> = {
    getSignedUrlPromise: jest.fn(
      (
        operation: "getObject" | "putObject",
        _params: object
      ): Promise<string> => {
        return Promise.resolve(
          `https://signed.example/${operation}/url?token=stub`
        )
      }
    )
  }

  const configValues: Record<string, unknown> = {
    "objectStorage.bucket": BUCKET,
    "objectStorage.region": "us-east-1",
    "objectStorage.signedUrlTtlSeconds": 600
  }
  const configService = {
    get: jest.fn((key: string) => configValues[key]),
    getOrThrow: jest.fn((key: string) => {
      if (configValues[key] === undefined) {
        throw new Error(`Missing config value: ${key}`)
      }
      return configValues[key]
    })
  }

  /* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/unbound-method */

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type PrismaStub = any

  function makeTx(): PrismaStub {
    return {
      $transaction: prisma.$transaction,
      artifact: prisma.artifact,
      auditEvent: prisma.auditEvent,
      dataset: prisma.dataset,
      datasetVersion: prisma.datasetVersion,
      membership: prisma.membership,
      project: prisma.project,
      uploadSession: prisma.uploadSession
    }
  }

  const prisma = {
    $transaction: jest.fn(
      <T>(fn: (tx: PrismaStub) => Promise<T>): Promise<T> => fn(makeTx())
    ),
    artifact: {
      create: jest.fn(({ data }: { data: ArtifactRow }) => {
        const row: ArtifactRow = {
          ...data,
          id: `art_${artifacts.size + 1}`
        }
        const key = `${row.bucket}::${row.objectKey}`
        if (
          [...artifacts.values()].some(
            a => `${a.bucket}::${a.objectKey}` === key
          )
        ) {
          throw new Error("UNIQUE constraint (bucket, objectKey) violated")
        }
        artifacts.set(row.id, row)
        return Promise.resolve(row)
      }),
      findUnique: jest.fn(
        ({
          where
        }: {
          where: {
            bucket_objectKey: { bucket: string; objectKey: string }
          }
        }) => {
          const target = `${where.bucket_objectKey.bucket}::${where.bucket_objectKey.objectKey}`
          const found = [...artifacts.values()].find(
            a => `${a.bucket}::${a.objectKey}` === target
          )
          return Promise.resolve(found ?? null)
        }
      )
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: AuditEventWriteData }) => {
        const row: AuditEventRecord = {
          ...data,
          createdAt: new Date().toISOString(),
          id: `audit_${audits.length + 1}`
        }
        audits.push(row)
        return Promise.resolve(row)
      })
    },
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      create: jest.fn(({ data }: { data: DatasetVersionWriteData }) => {
        const row: DatasetVersionRecord = {
          ...data,
          createdAt: new Date().toISOString(),
          id: `dv_${versions.size + 1}`,
          updatedAt: new Date().toISOString()
        }
        versions.set(row.id, row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(({ where }: { where: { datasetId: string } }) => {
        const matching = [...versions.values()]
          .filter(v => v.datasetId === where.datasetId)
          .sort((a, b) =>
            String(b.createdAt).localeCompare(String(a.createdAt))
          )
        return Promise.resolve(matching[0] ?? null)
      })
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const userId = where.userId as string
        if (where.projectId === null) {
          return Promise.resolve(
            memberships.filter(m => m.projectId === null && m.userId === userId)
          )
        }
        if (typeof where.projectId === "string") {
          return Promise.resolve(
            memberships.filter(
              m => m.projectId === where.projectId && m.userId === userId
            )
          )
        }
        return Promise.resolve(memberships.filter(m => m.userId === userId))
      })
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? project : null)
      )
    },
    uploadSession: {
      create: jest.fn(
        ({ data }: { data: Partial<UploadSessionRow> & { id?: string } }) => {
          const id = data.id ?? `ups_${sessions.size + 1}`
          const row: UploadSessionRow = {
            clientSha256: data.clientSha256 ?? null,
            completedArtifactId: null,
            completedAt: null,
            createdAt: new Date(),
            datasetId: data.datasetId,
            expectedContentType: data.expectedContentType ?? null,
            expectedSizeBytes: data.expectedSizeBytes ?? null,
            expiresAt: new Date(data.expiresAt as Date | string),
            failureReason: null,
            id,
            requestedByUserId: data.requestedByUserId,
            status: data.status ?? "CREATED",
            targetBucket: data.targetBucket,
            targetObjectKey: data.targetObjectKey,
            updatedAt: new Date()
          }
          sessions.set(id, row)
          return Promise.resolve(row)
        }
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(sessions.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<UploadSessionRow>
          where: { id: string }
        }) => {
          const existing = sessions.get(where.id)
          if (!existing) throw new Error(`session ${where.id} not found`)
          const updated: UploadSessionRow = {
            ...existing,
            ...data,
            updatedAt: new Date()
          }
          sessions.set(where.id, updated)
          return Promise.resolve(updated)
        }
      )
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        ArtifactScopeValidator,
        ObjectStorageService,
        ProjectWorkspacePermissionService,
        UploadSessionsService,
        { provide: ConfigService, useValue: configService },
        { provide: OBJECT_STORAGE_S3_CLIENT, useValue: fakeS3 },
        { provide: PrismaService, useValue: prisma }
      ]
    }).compile()

    service = moduleRef.get(UploadSessionsService)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    sessions.clear()
    artifacts.clear()
    versions.clear()
    audits.length = 0
    memberships.length = 0
    memberships.push(memberMembership, viewerMembership)
  })

  it("creates an upload session with a scoped object key and signed PUT URL", async () => {
    const response = await service.create(
      DATASET_ID,
      {
        filename: "raw.zip",
        expectedContentType: "application/zip",
        expectedSizeBytes: 1024
      },
      memberUser
    )

    expect(response.method).toBe("PUT")
    expect(response.target.bucket).toBe(BUCKET)
    expect(response.target.objectKey).toMatch(
      new RegExp(
        `^orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/uploads/ups_[a-f0-9]+/raw\\.zip$`
      )
    )
    expect(response.uploadSessionId).toMatch(/^ups_[a-f0-9]+$/)
    expect(response.uploadUrl).toContain("https://signed.example/putObject")
    expect(response.status).toBe("CREATED")

    expect(fakeS3.getSignedUrlPromise).toHaveBeenCalledWith(
      "putObject",
      expect.objectContaining({
        Bucket: BUCKET,
        ContentLength: 1024,
        ContentType: "application/zip",
        Key: response.target.objectKey
      })
    )
    expect(audits[0]).toMatchObject({
      entityType: "UploadSession",
      eventType: "UPLOAD_SESSION_CREATED",
      organizationId: ORG_ID,
      projectId: PROJECT_ID
    })
  })

  it("complete creates a single Artifact and RAW DatasetVersion in one transaction", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)
    const result = await service.complete(
      created.uploadSessionId,
      {
        clientSha256: SHA,
        contentType: "application/zip",
        sizeBytes: 1024,
        uploadedObjectKey: created.target.objectKey
      },
      memberUser
    )

    expect(result.state).toBe("RAW")
    expect(versions.size).toBe(1)
    expect(artifacts.size).toBe(1)
    const artifact = [...artifacts.values()][0]
    expect(artifact.kind).toBe("RAW_ARCHIVE")
    expect(artifact.visibility).toBe("PUBLIC_WITHIN_PROJECT")
    expect(artifact.isImmutable).toBe(true)
    expect(artifact.bucket).toBe(BUCKET)
    expect(artifact.objectKey).toBe(created.target.objectKey)
    expect(artifact.sha256).toBe(SHA)
    expect(artifact.sizeBytes).toEqual(BigInt(1024))
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)

    const completionAudit = audits.find(
      a => a.eventType === "UPLOAD_SESSION_COMPLETED"
    )
    expect(completionAudit).toBeDefined()
  })

  it("repeated complete is idempotent for matching payload", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)
    const completionPayload = {
      clientSha256: SHA,
      contentType: "application/zip",
      sizeBytes: 1024,
      uploadedObjectKey: created.target.objectKey
    }
    const first = await service.complete(
      created.uploadSessionId,
      completionPayload,
      memberUser
    )
    const second = await service.complete(
      created.uploadSessionId,
      completionPayload,
      memberUser
    )

    expect(second.artifactId).toBe(first.artifactId)
    expect(second.datasetVersionId).toBe(first.datasetVersionId)
    expect(versions.size).toBe(1)
    expect(artifacts.size).toBe(1)
  })

  it("repeated complete with different sha rejects with CONFLICT", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)
    await service.complete(
      created.uploadSessionId,
      {
        clientSha256: SHA,
        contentType: "application/zip",
        sizeBytes: 1024,
        uploadedObjectKey: created.target.objectKey
      },
      memberUser
    )

    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: "f".repeat(64),
          contentType: "application/zip",
          sizeBytes: 1024,
          uploadedObjectKey: created.target.objectKey
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it("rejects complete when uploadedObjectKey is outside the session prefix", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)

    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: SHA,
          sizeBytes: 1024,
          uploadedObjectKey: `orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/uploads/other_session/raw.zip`
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(versions.size).toBe(0)
    expect(artifacts.size).toBe(0)
  })

  it("rejects complete with a path-traversal objectKey", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)

    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: SHA,
          sizeBytes: 1024,
          uploadedObjectKey: `${created.target.objectKey}/../escape.zip`
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("VIEWER cannot create an upload session", async () => {
    await expect(
      service.create(DATASET_ID, {}, viewerUser)
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("VIEWER cannot complete an upload session even if one was opened", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)
    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: SHA,
          sizeBytes: 1024,
          uploadedObjectKey: created.target.objectKey
        },
        viewerUser
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("checksum mismatch marks session FAILED_CHECKSUM and does not create RAW version", async () => {
    const created = await service.create(
      DATASET_ID,
      { clientSha256: SHA },
      memberUser
    )

    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: "a".repeat(64),
          sizeBytes: 1024,
          uploadedObjectKey: created.target.objectKey
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(ConflictException)

    const session = sessions.get(created.uploadSessionId)
    expect(session?.status).toBe("FAILED_CHECKSUM")
    expect(versions.size).toBe(0)
    expect(artifacts.size).toBe(0)
    expect(
      audits.some(a => a.eventType === "UPLOAD_SESSION_FAILED_CHECKSUM")
    ).toBe(true)
  })

  it("expired session cannot be completed", async () => {
    const created = await service.create(DATASET_ID, {}, memberUser)
    const session = sessions.get(created.uploadSessionId)
    if (session) {
      session.expiresAt = new Date(Date.now() - 60_000)
    }

    await expect(
      service.complete(
        created.uploadSessionId,
        {
          clientSha256: SHA,
          sizeBytes: 1024,
          uploadedObjectKey: created.target.objectKey
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(ConflictException)
    expect(sessions.get(created.uploadSessionId)?.status).toBe("EXPIRED")
  })
})

/* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/unbound-method */
