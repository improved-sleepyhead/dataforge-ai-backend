import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { ReportSummaryCacheService } from "./report-summary-cache.service"
import { ReportsService } from "./reports.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"

const project: ProjectRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud Detection",
  organizationId: ORG_ID,
  policyVersion: "banking_strict_v1",
  riskProfile: "banking_strict",
  slug: "fraud-detection",
  updatedAt: "2026-05-27T00:00:00.000Z"
}
const dataset: DatasetRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  domain: "fraud_detection",
  id: DATASET_ID,
  modalities: ["tabular"],
  name: "Transactions",
  primaryTaskType: "classification",
  projectId: PROJECT_ID,
  riskProfile: "banking_strict",
  slug: "transactions",
  status: "ACTIVE",
  targetLabel: "is_fraud",
  updatedAt: "2026-05-27T00:00:00.000Z"
}
const version: DatasetVersionRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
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
  state: DatasetVersionState.PROFILED,
  summary: null,
  updatedAt: "2026-05-27T00:00:00.000Z",
  versionName: "v1"
}

interface ArtifactRow {
  contentType: null | string
  createdAt: string
  datasetVersionId: null | string
  id: string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  schemaVersion: null | string
  sha256: null | string
  visibility: string
}

function buildArtifacts(): ArtifactRow[] {
  return [
    {
      contentType: "application/json",
      createdAt: "2026-05-27T01:00:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_dataforge",
      isImmutable: true,
      kind: "DATAFORGE_REPORT",
      metadata: {
        summary: {
          blockerCount: 0,
          datasetScore: 0.92,
          readiness: "READY"
        }
      },
      schemaVersion: "dataforge_report.v1",
      sha256: "ddd1",
      visibility: "PUBLIC_WITHIN_PROJECT"
    },
    {
      contentType: "application/json",
      createdAt: "2026-05-27T00:30:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_decision",
      isImmutable: true,
      kind: "DECISION_REPORT",
      metadata: { summary: { recommendationCount: 7 } },
      schemaVersion: "decision_report.v1",
      sha256: "ddd2",
      visibility: "RESTRICTED"
    },
    {
      contentType: "application/x-jsonlines",
      createdAt: "2026-05-27T00:45:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_recs",
      isImmutable: true,
      kind: "RECOMMENDED_ACTIONS",
      metadata: { summary: { totalRecommendations: 7 } },
      schemaVersion: "recommended_actions.v1",
      sha256: "rrr1",
      visibility: "PUBLIC_WITHIN_PROJECT"
    },
    {
      contentType: "application/x-jsonlines",
      createdAt: "2026-05-27T00:50:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_review_dq",
      isImmutable: true,
      kind: "REVIEW_QUEUE",
      metadata: { summary: { itemsCount: 42 } },
      schemaVersion: "review_queue.v1",
      sha256: "qqq1",
      visibility: "PUBLIC_WITHIN_PROJECT"
    },
    {
      contentType: "application/x-jsonlines",
      createdAt: "2026-05-27T00:55:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_review_pii",
      isImmutable: true,
      kind: "PROBABLE_LABEL_ERROR_CANDIDATES",
      metadata: {
        summary: { itemsCount: 12, ssn: "should-not-leak" }
      },
      schemaVersion: "probable_label_errors.v1",
      sha256: "qqq2",
      visibility: "PRIVACY_RESTRICTED"
    },
    {
      contentType: "application/octet-stream",
      createdAt: "2026-05-27T00:55:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "art_internal",
      isImmutable: true,
      kind: "DECISION_REPORT",
      metadata: null,
      schemaVersion: null,
      sha256: null,
      visibility: "SYSTEM_INTERNAL"
    }
  ]
}

const memberUser: CurrentUserPayload = {
  email: "ml@example.test",
  id: "user_member",
  role: GlobalRole.ML_ENGINEER
}
const riskUser: CurrentUserPayload = {
  email: "risk@example.test",
  id: "user_risk",
  role: GlobalRole.RISK_OFFICER
}
const outsiderUser: CurrentUserPayload = {
  email: "outsider@example.test",
  id: "user_outsider",
  role: GlobalRole.ML_ENGINEER
}

const memberMembership: MembershipRecord = {
  id: "m_member",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.ML_ENGINEER,
  userId: memberUser.id
}
const riskMembership: MembershipRecord = {
  id: "m_risk",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.RISK_OFFICER,
  userId: riskUser.id
}

function makeService(initial: { artifacts?: ArtifactRow[] } = {}): {
  artifacts: ArtifactRow[]
  memberships: MembershipRecord[]
  service: ReportsService
} {
  const memberships: MembershipRecord[] = [memberMembership, riskMembership]
  const artifacts: ArtifactRow[] = initial.artifacts ?? buildArtifacts()

  const prisma: any = {
    artifact: {
      findMany: jest.fn(
        ({
          where
        }: {
          where: { datasetVersionId: string; kind?: { in: string[] } }
        }) => {
          const filtered = artifacts.filter(
            a =>
              a.datasetVersionId === where.datasetVersionId &&
              (where.kind ? where.kind.in.includes(a.kind) : true)
          )
          // emulate orderBy createdAt desc
          return Promise.resolve(
            [...filtered].sort((a, b) =>
              String(b.createdAt).localeCompare(String(a.createdAt))
            )
          )
        }
      )
    },
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === VERSION_ID ? version : null)
      )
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
    }
  }
  const projectPermissions = new ProjectWorkspacePermissionService(
    prisma as ConstructorParameters<typeof ProjectWorkspacePermissionService>[0]
  )
  const workflowPermissions = new DatasetWorkflowPermissionService(
    projectPermissions
  )
  const cache = new ReportSummaryCacheService()
  const service = new ReportsService(
    prisma as ConstructorParameters<typeof ReportsService>[0],
    projectPermissions,
    workflowPermissions,
    cache
  )
  return { artifacts, memberships, service }
}

describe("ReportsService", () => {
  it("returns DATAFORGE_REPORT as primary report with summary and source identity", async () => {
    const { service } = makeService()
    const response = await service.getLatestReport(VERSION_ID, memberUser)

    expect(response.datasetVersionId).toBe(VERSION_ID)
    expect(response.report).toMatchObject({
      artifactId: "art_dataforge",
      kind: "DATAFORGE_REPORT",
      restricted: false,
      sourceArtifactId: "art_dataforge",
      sourceArtifactSha256: "ddd1",
      summary: { blockerCount: 0, datasetScore: 0.92, readiness: "READY" }
    })
    // Refs must include other visible analyze artifacts.
    expect(response.artifacts.map(a => a.kind)).toEqual(
      expect.arrayContaining([
        "DATAFORGE_REPORT",
        "DECISION_REPORT",
        "RECOMMENDED_ACTIONS",
        "REVIEW_QUEUE",
        "PROBABLE_LABEL_ERROR_CANDIDATES"
      ])
    )
    // SYSTEM_INTERNAL artifacts must never be surfaced.
    expect(
      response.artifacts.find(a => a.artifactId === "art_internal")
    ).toBeUndefined()
  })

  it("redacts RESTRICTED and PRIVACY_RESTRICTED artifacts for ML_ENGINEER without permission", async () => {
    const { service } = makeService()
    const response = await service.getLatestReport(VERSION_ID, memberUser)

    const decisionRef = response.artifacts.find(
      a => a.kind === "DECISION_REPORT"
    )
    expect(decisionRef).toBeDefined()
    expect(decisionRef?.restricted).toBe(true)
    expect(decisionRef?.artifactId).toBeNull()
    expect(decisionRef?.signedDownloadAvailable).toBe(false)

    const piiRef = response.artifacts.find(
      a => a.kind === "PROBABLE_LABEL_ERROR_CANDIDATES"
    )
    expect(piiRef?.restricted).toBe(true)
    expect(piiRef?.artifactId).toBeNull()
  })

  it("RISK_OFFICER receives DECISION_REPORT and PRIVACY_RESTRICTED refs un-redacted", async () => {
    const { service } = makeService()
    const response = await service.getLatestReport(VERSION_ID, riskUser)
    const decisionRef = response.artifacts.find(
      a => a.kind === "DECISION_REPORT"
    )
    expect(decisionRef?.restricted).toBe(false)
    expect(decisionRef?.artifactId).toBe("art_decision")
    const piiRef = response.artifacts.find(
      a => a.kind === "PROBABLE_LABEL_ERROR_CANDIDATES"
    )
    expect(piiRef?.restricted).toBe(false)
  })

  it("treats outsiders without project access as 404 to avoid leaks", async () => {
    const { service } = makeService()
    await expect(
      service.getLatestReport(VERSION_ID, outsiderUser)
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("returns null report when no analyze artifacts exist", async () => {
    const { service } = makeService({ artifacts: [] })
    const response = await service.getLatestReport(VERSION_ID, memberUser)
    expect(response.report).toBeNull()
    expect(response.artifacts).toEqual([])
  })

  it("recommendations endpoint exposes summary with sourceArtifactSha256", async () => {
    const { service } = makeService()
    const response = await service.getRecommendations(VERSION_ID, memberUser)
    expect(response.recommendations).toMatchObject({
      artifactId: "art_recs",
      kind: "RECOMMENDED_ACTIONS",
      restricted: false,
      sourceArtifactId: "art_recs",
      sourceArtifactSha256: "rrr1",
      summary: { totalRecommendations: 7 }
    })
  })

  it("review queues endpoint redacts privacy-sensitive artifacts and strips raw PII", async () => {
    const { service } = makeService()
    const response = await service.getReviewQueues(VERSION_ID, memberUser)
    const labelErrors = response.reviewQueues.find(
      q => q.kind === "PROBABLE_LABEL_ERROR_CANDIDATES"
    )
    expect(labelErrors?.restricted).toBe(true)
    expect(labelErrors?.summary).toBeNull()
    expect(labelErrors?.sourceArtifactSha256).toBeNull()

    const dq = response.reviewQueues.find(q => q.kind === "REVIEW_QUEUE")
    expect(dq?.restricted).toBe(false)
    expect(dq?.summary).toEqual({ itemsCount: 42 })
  })

  it("recommendations endpoint returns null when no RECOMMENDED_ACTIONS artifact exists", async () => {
    const { service } = makeService({
      artifacts: buildArtifacts().filter(a => a.kind !== "RECOMMENDED_ACTIONS")
    })
    const response = await service.getRecommendations(VERSION_ID, memberUser)
    expect(response.recommendations).toBeNull()
  })

  it("response payload never carries raw artifact bytes or signed URLs", async () => {
    const { service } = makeService()
    const response = await service.getLatestReport(VERSION_ID, memberUser)
    const serialized = JSON.stringify(response)
    expect(serialized).not.toMatch(/raw[A-Za-z]/)
    expect(serialized).not.toContain("https://signed.example")
    expect(serialized).not.toContain("Bearer ")
    expect(serialized).not.toContain("X-DataForge-Signature")
  })
})
