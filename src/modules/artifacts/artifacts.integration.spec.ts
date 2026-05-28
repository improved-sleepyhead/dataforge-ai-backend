import { ForbiddenException, NotFoundException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import type {
  AuditEventRecord,
  AuditEventWriteData,
  MembershipRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ArtifactsService } from "./artifacts.service"
import {
  OBJECT_STORAGE_S3_CLIENT,
  ObjectStorageService,
  type S3LikeClient
} from "./object-storage.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { SignedUrlService } from "./signed-url.service"
import type { ArtifactRecordLike } from "./artifact.mapper"

const FIXED_NOW_MS = Date.parse("2026-05-26T10:00:00.000Z")

const project = {
  id: "project_1",
  organizationId: "org_1"
}

const adminUser = {
  email: "admin@example.test",
  id: "user_admin",
  name: "Admin",
  role: GlobalRole.ADMIN
} satisfies CurrentUserPayload

const memberUser = {
  email: "member@example.test",
  id: "user_member",
  name: "Member",
  role: GlobalRole.ML_ENGINEER
} satisfies CurrentUserPayload

const riskUser = {
  email: "risk@example.test",
  id: "user_risk",
  name: "Risk Officer",
  role: GlobalRole.RISK_OFFICER
} satisfies CurrentUserPayload

const viewerRiskUser = {
  email: "viewer-risk@example.test",
  id: "user_viewer_risk",
  name: "Viewer Risk",
  role: GlobalRole.RISK_OFFICER
} satisfies CurrentUserPayload

const outsiderUser = {
  email: "outsider@example.test",
  id: "user_outsider",
  name: "Outsider",
  role: GlobalRole.ML_ENGINEER
} satisfies CurrentUserPayload

const memberMembership: MembershipRecord = {
  createdAt: new Date(FIXED_NOW_MS).toISOString(),
  id: "m_member",
  organizationId: project.organizationId,
  projectId: project.id,
  role: GlobalRole.ML_ENGINEER,
  updatedAt: new Date(FIXED_NOW_MS).toISOString(),
  userId: memberUser.id
}

const viewerRiskMembership: MembershipRecord = {
  createdAt: new Date(FIXED_NOW_MS).toISOString(),
  id: "m_viewer_risk",
  organizationId: project.organizationId,
  projectId: project.id,
  role: GlobalRole.VIEWER,
  updatedAt: new Date(FIXED_NOW_MS).toISOString(),
  userId: viewerRiskUser.id
}

const riskMembership: MembershipRecord = {
  createdAt: new Date(FIXED_NOW_MS).toISOString(),
  id: "m_risk",
  organizationId: project.organizationId,
  projectId: project.id,
  role: GlobalRole.RISK_OFFICER,
  updatedAt: new Date(FIXED_NOW_MS).toISOString(),
  userId: riskUser.id
}

function buildArtifact(
  overrides: Partial<ArtifactRecordLike> = {}
): ArtifactRecordLike {
  return {
    bucket: "dataforgeai-artifacts",
    contentType: "application/json",
    createdAt: new Date(FIXED_NOW_MS).toISOString(),
    datasetId: "dataset_1",
    datasetVersionId: "dv_1",
    id: "artifact_public",
    isImmutable: true,
    kind: "DECISION_REPORT",
    metadata: { summary: { score: 0.91, severity: "low" } },
    objectKey:
      "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/decision_report.json",
    organizationId: project.organizationId,
    platformJobId: "job_1",
    projectId: project.id,
    schemaVersion: "decision_report.v1",
    sha256: "deadbeef",
    sizeBytes: 1024n,
    uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/decision_report.json",
    visibility: "PUBLIC_WITHIN_PROJECT",
    ...overrides
  }
}

describe("ArtifactsModule integration", () => {
  let artifactsService: ArtifactsService
  const artifacts = new Map<string, ArtifactRecordLike>()
  const memberships: MembershipRecord[] = []
  const auditEvents: AuditEventRecord[] = []

  const signedUrlPromiseMock = jest.fn(
    (operation: "getObject", params: object): Promise<string> => {
      void operation
      void params
      return Promise.resolve("https://example/signed-url")
    }
  )
  const fakeS3: jest.Mocked<S3LikeClient> = {
    getSignedUrlPromise: signedUrlPromiseMock,
    putObject: jest.fn((params: object) => {
      void params
      return { promise: () => Promise.resolve({}) }
    })
  }

  const configValues: Record<string, unknown> = {
    "objectStorage.bucket": "dataforgeai-artifacts",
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

  const prisma = {
    artifact: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        return Promise.resolve(artifacts.get(where.id) ?? null)
      })
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: AuditEventWriteData }) => {
        const event: AuditEventRecord = {
          ...data,
          createdAt: new Date(FIXED_NOW_MS).toISOString(),
          id: `audit_${auditEvents.length + 1}`
        }
        auditEvents.push(event)
        return Promise.resolve(event)
      })
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const userId = where.userId as string | undefined
        const projectId = where.projectId as string | undefined
        return Promise.resolve(
          memberships.filter(membership => {
            if (userId && membership.userId !== userId) return false
            if (projectId !== undefined && membership.projectId !== projectId)
              return false
            return true
          })
        )
      })
    }
  }

  beforeAll(async () => {
    jest.spyOn(Date, "now").mockReturnValue(FIXED_NOW_MS)

    const moduleRef = await Test.createTestingModule({
      providers: [
        ArtifactsService,
        ObjectStorageService,
        ProjectWorkspacePermissionService,
        SignedUrlService,
        { provide: ConfigService, useValue: configService },
        { provide: PrismaService, useValue: prisma },
        { provide: OBJECT_STORAGE_S3_CLIENT, useValue: fakeS3 }
      ]
    }).compile()

    artifactsService = moduleRef.get(ArtifactsService)
  })

  afterAll(() => {
    jest.restoreAllMocks()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    artifacts.clear()
    memberships.length = 0
    memberships.push(memberMembership, riskMembership, viewerRiskMembership)
    auditEvents.length = 0
  })

  it("rejects access when the user has no project membership", async () => {
    artifacts.set("artifact_public", buildArtifact())
    await expect(
      artifactsService.getById("artifact_public", outsiderUser)
    ).rejects.toThrow(ForbiddenException)
  })

  it("issues a signed download URL for a public artifact without writing audit", async () => {
    artifacts.set("artifact_public", buildArtifact())

    const result = await artifactsService.issueSignedDownloadUrl(
      "artifact_public",
      "decision-report.json",
      memberUser
    )

    expect(signedUrlPromiseMock).toHaveBeenCalledWith(
      "getObject",
      expect.objectContaining({
        Bucket: "dataforgeai-artifacts",
        Expires: 600,
        Key: "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/decision_report.json",
        ResponseContentDisposition:
          'attachment; filename="decision-report.json"'
      })
    )
    expect(result).toMatchObject({
      artifactId: "artifact_public",
      expiresInSeconds: 600,
      url: "https://example/signed-url",
      visibility: "PUBLIC_WITHIN_PROJECT"
    })
    expect(auditEvents).toHaveLength(0)
  })

  it("blocks signed URL issuance for SYSTEM_INTERNAL artifacts to non-admins", async () => {
    artifacts.set(
      "artifact_internal",
      buildArtifact({
        id: "artifact_internal",
        objectKey:
          "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/internal/system.json",
        uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/internal/system.json",
        visibility: "SYSTEM_INTERNAL"
      })
    )

    await expect(
      artifactsService.issueSignedDownloadUrl(
        "artifact_internal",
        undefined,
        memberUser
      )
    ).rejects.toThrow(ForbiddenException)
    expect(signedUrlPromiseMock).not.toHaveBeenCalled()
  })

  it("blocks PRIVACY_RESTRICTED artifact access for non-risk roles", async () => {
    artifacts.set(
      "artifact_privacy",
      buildArtifact({
        id: "artifact_privacy",
        objectKey:
          "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        visibility: "PRIVACY_RESTRICTED"
      })
    )

    await expect(
      artifactsService.getById("artifact_privacy", memberUser)
    ).rejects.toThrow(ForbiddenException)
  })

  it("blocks PRIVACY_RESTRICTED artifact when JWT role is risk but membership is viewer", async () => {
    artifacts.set(
      "artifact_privacy",
      buildArtifact({
        id: "artifact_privacy",
        objectKey:
          "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        visibility: "PRIVACY_RESTRICTED"
      })
    )

    await expect(
      artifactsService.getById("artifact_privacy", viewerRiskUser)
    ).rejects.toThrow(ForbiddenException)
  })

  it("issues a signed URL for PRIVACY_RESTRICTED artifact and writes SIGNED_URL_ISSUED audit", async () => {
    artifacts.set(
      "artifact_privacy",
      buildArtifact({
        id: "artifact_privacy",
        objectKey:
          "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/privacy/restricted.jsonl",
        visibility: "PRIVACY_RESTRICTED"
      })
    )

    const result = await artifactsService.issueSignedDownloadUrl(
      "artifact_privacy",
      undefined,
      riskUser
    )

    expect(result.visibility).toBe("PRIVACY_RESTRICTED")
    expect(auditEvents).toHaveLength(1)
    const audit = auditEvents[0]
    expect(audit).toMatchObject({
      actorUserId: riskUser.id,
      entityId: "artifact_privacy",
      entityType: "Artifact",
      eventType: "SIGNED_URL_ISSUED",
      organizationId: project.organizationId,
      projectId: project.id
    })
    const metadata = audit.metadata
    expect(metadata.visibility).toBe("PRIVACY_RESTRICTED")
    expect(metadata.expiresInSeconds).toBe(600)
    expect(metadata).not.toHaveProperty("objectKey")
    expect(JSON.stringify(audit)).not.toContain("restricted.jsonl")
    expect(JSON.stringify(audit)).not.toContain("https://example/signed-url")
  })

  it("returns a UI preview without downloading the artifact payload", async () => {
    artifacts.set("artifact_public", buildArtifact())

    const preview = await artifactsService.getPreviewSummary(
      "artifact_public",
      memberUser
    )

    expect(preview).toMatchObject({
      hasSummary: true,
      id: "artifact_public",
      kind: "DECISION_REPORT",
      schemaVersion: "decision_report.v1",
      sha256: "deadbeef",
      signedDownloadAvailable: true,
      summary: { score: 0.91, severity: "low" },
      visibility: "PUBLIC_WITHIN_PROJECT"
    })
    expect(signedUrlPromiseMock).not.toHaveBeenCalled()
  })

  it("throws NotFound for unknown artifacts", async () => {
    await expect(
      artifactsService.getById("missing", adminUser)
    ).rejects.toThrow(NotFoundException)
  })
})
