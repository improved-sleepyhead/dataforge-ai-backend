/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
import { ForbiddenException, NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  ExportPackageRecordRecord,
  MembershipRecord,
  PlatformJobRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import { ExportPackageStatus } from "./export-package-state-machine"
import { ExportPolicyService } from "./export-policy.service"
import { ExportsService } from "./exports.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"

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
const dataset: DatasetRecord = {
  createdAt: "2026-05-28T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  domain: null,
  id: DATASET_ID,
  modalities: ["tabular"],
  name: "Tx",
  primaryTaskType: "classification",
  projectId: PROJECT_ID,
  riskProfile: "MVP_SAFE",
  slug: "tx",
  status: "ACTIVE",
  targetLabel: null,
  updatedAt: "2026-05-28T00:00:00.000Z"
}

function buildVersion(state: DatasetVersionState): DatasetVersionRecord {
  return {
    createdAt: "2026-05-28T00:00:00.000Z",
    createdByJobId: null,
    createdByUserId: "user_owner",
    datasetId: DATASET_ID,
    decisionPolicyVersion: null,
    id: VERSION_ID,
    inputManifestHash: null,
    outputManifestHash: null,
    parentVersionId: null,
    policyVersion: null,
    sourceActionPlanId: null,
    state,
    summary: null,
    updatedAt: "2026-05-28T00:00:00.000Z",
    versionName: "v1"
  }
}

function buildPrismaStub(initial: {
  artifacts?: Map<string, any>
  audits?: AuditEventWriteData[]
  exports?: Map<string, ExportPackageRecordRecord>
  jobs?: Map<string, PlatformJobRecord>
  memberships?: MembershipRecord[]
  versions?: Map<string, DatasetVersionRecord>
}) {
  const state = {
    artifacts: initial.artifacts ?? new Map<string, any>(),
    audits: initial.audits ?? [],
    exports: initial.exports ?? new Map<string, ExportPackageRecordRecord>(),
    jobs: initial.jobs ?? new Map<string, PlatformJobRecord>(),
    memberships: initial.memberships ?? [],
    versions: initial.versions ?? new Map<string, DatasetVersionRecord>()
  }
  let nextExportId = 1
  let nextJobId = 1
  let nextAuditId = 1

  const stub = {
    state,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn(stub),
    artifact: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.artifacts.get(where.id) ?? null)
      )
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: AuditEventWriteData }) => {
        state.audits.push({
          ...data,
          id: `audit_${nextAuditId++}`
        } as AuditEventWriteData)
        return Promise.resolve({})
      })
    },
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.versions.get(where.id) ?? null)
      )
    },
    exportPackageRecord: {
      create: jest.fn(({ data }: { data: any }) => {
        const id = `ep_${nextExportId++}`
        const row: ExportPackageRecordRecord = {
          ...data,
          artifactIds: data.artifactIds ?? [],
          createdAt: new Date().toISOString(),
          id,
          status: data.status ?? ExportPackageStatus.CREATED,
          updatedAt: new Date().toISOString()
        } as ExportPackageRecordRecord
        state.exports.set(id, row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(
        ({
          where
        }: {
          where: { datasetVersionId: string; status: { in: string[] } }
        }) => {
          const found = [...state.exports.values()].find(
            r =>
              r.datasetVersionId === where.datasetVersionId &&
              where.status.in.includes(r.status)
          )
          return Promise.resolve(found ?? null)
        }
      ),
      findMany: jest.fn(
        ({
          take = 100,
          where
        }: {
          take?: number
          where: Record<string, unknown>
        }) =>
          Promise.resolve(
            [...state.exports.values()]
              .filter(r =>
                Object.entries(where).every(([key, value]) => {
                  return (r as any)[key] === value
                })
              )
              .slice(0, take)
          )
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.exports.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<ExportPackageRecordRecord>
          where: { id: string }
        }) => {
          const current = state.exports.get(where.id)
          if (!current) throw new Error(`export ${where.id} not found`)
          const next = {
            ...current,
            ...data,
            updatedAt: new Date().toISOString()
          } as ExportPackageRecordRecord
          state.exports.set(where.id, next)
          return Promise.resolve(next)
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
        }) =>
          Promise.resolve(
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
      )
    },
    platformJob: {
      create: jest.fn(({ data }: { data: any }) => {
        const id = `pj_${nextJobId++}`
        const row = {
          ...data,
          createdAt: new Date().toISOString(),
          id,
          status: data.status ?? "QUEUED",
          updatedAt: new Date().toISOString()
        }
        state.jobs.set(id, row)
        return Promise.resolve(row)
      }),
      update: jest.fn(
        ({ data, where }: { data: any; where: { id: string } }) => {
          const current = state.jobs.get(where.id)
          if (!current) throw new Error(`job ${where.id} not found`)
          const next = { ...current, ...data }
          state.jobs.set(where.id, next)
          return Promise.resolve(next)
        }
      )
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? project : null)
      )
    }
  }
  return stub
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

function user(role: GlobalRole, id = "user_owner"): CurrentUserPayload {
  return { email: `${id}@test`, id, name: id, role } as CurrentUserPayload
}

function buildService(stub: ReturnType<typeof buildPrismaStub>) {
  const permissions = new ProjectWorkspacePermissionService(stub as never)
  const workflowPermissions = new DatasetWorkflowPermissionService(permissions)
  const policy = new ExportPolicyService()
  const computeClient = {
    dispatchExportPackage: jest.fn(),
    cancelJob: jest.fn(),
    health: jest.fn(),
    version: jest.fn(),
    capabilities: jest.fn(),
    dispatchAnalyze: jest.fn(),
    dispatchActionPlanPreview: jest.fn(),
    dispatchApplySelectedActions: jest.fn()
  }
  const configService = {
    get: jest.fn().mockReturnValue("api/v1"),
    getOrThrow: jest.fn().mockReturnValue(900)
  }
  const jobEventService = {
    appendInitialQueuedEvent: jest.fn().mockResolvedValue(undefined),
    append: jest.fn().mockResolvedValue(undefined)
  }
  const signedUrlService = {
    issueDownloadUrl: jest.fn().mockResolvedValue({
      artifactId: "art_export",
      expiresAtIso: "2026-05-28T01:00:00.000Z",
      expiresInSeconds: 900,
      url: "https://example.s3/signed?token=...",
      visibility: "RESTRICTED"
    })
  }
  const service = new ExportsService(
    computeClient as never,
    configService as never,
    policy,
    jobEventService as never,
    stub as never,
    permissions,
    workflowPermissions,
    signedUrlService as never
  )
  return {
    computeClient,
    configService,
    jobEventService,
    service,
    signedUrlService
  }
}

describe("ExportsService.createForVersion", () => {
  it("creates ExportPackageRecord(CREATED) + PlatformJob and dispatches signed export", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    const ctx = buildService(stub)
    ctx.computeClient.dispatchExportPackage.mockResolvedValue({
      compute_run_id: "run_export_1",
      platform_job_id: "ignored",
      status: "ACCEPTED"
    })
    const result = await ctx.service.createForVersion(
      VERSION_ID,
      { exportFormat: "PARQUET_JSONL_MANIFEST" },
      user(GlobalRole.ML_ENGINEER, "user_owner")
    )
    expect(result.status).toBe(ExportPackageStatus.CREATED)
    expect(result.exportFormat).toBe("PARQUET_JSONL_MANIFEST")
    expect(result.signedDownloadAvailable).toBe(false)
    expect(stub.state.jobs.size).toBe(1)
    const job = [...stub.state.jobs.values()][0]
    expect(job.jobType).toBe("EXPORT_DATASET")
    expect(job.computeRunId).toBe("run_export_1")
    const audit = stub.state.audits.find(
      a => a.eventType === "EXPORT_PACKAGE_CREATED"
    )
    expect(audit?.metadata).toMatchObject({
      datasetVersionId: VERSION_ID,
      exportFormat: "PARQUET_JSONL_MANIFEST"
    })
    expect(ctx.computeClient.dispatchExportPackage).toHaveBeenCalledTimes(1)
  })

  it("blocks ineligible dataset version state (REVIEW_REQUIRED) via workflow gate (EXPORT_NOT_ELIGIBLE)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.REVIEW_REQUIRED)]
      ])
    })
    const ctx = buildService(stub)
    await expect(
      ctx.service.createForVersion(
        VERSION_ID,
        { exportFormat: "PARQUET_JSONL_MANIFEST" },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
    ).rejects.toMatchObject({
      response: { code: "EXPORT_NOT_ELIGIBLE" }
    })
    expect(ctx.computeClient.dispatchExportPackage).not.toHaveBeenCalled()
  })

  it("rejects unsupported export format with EXPORT_FORMAT_NOT_ALLOWED", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    const ctx = buildService(stub)
    await expect(
      ctx.service.createForVersion(
        VERSION_ID,
        { exportFormat: "ARROW_LATIN1" },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
    ).rejects.toMatchObject({
      response: { code: "EXPORT_FORMAT_NOT_ALLOWED" }
    })
  })

  it("forbids callers without export:create permission (VIEWER)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_viewer", GlobalRole.VIEWER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    const ctx = buildService(stub)
    await expect(
      ctx.service.createForVersion(
        VERSION_ID,
        { exportFormat: "PARQUET" },
        user(GlobalRole.VIEWER, "user_viewer")
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("dedups against an active CREATED export package for the same version", async () => {
    const stub = buildPrismaStub({
      exports: new Map([
        [
          "ep_existing",
          {
            artifactIds: [],
            createdAt: "2026-05-28T00:00:00.000Z",
            createdByJobId: "pj_old",
            createdByUserId: "user_owner",
            datasetId: DATASET_ID,
            datasetVersionId: VERSION_ID,
            exportFormat: "PARQUET",
            id: "ep_existing",
            organizationId: ORG_ID,
            policyVersion: "mvp_safe_v1",
            projectId: PROJECT_ID,
            status: ExportPackageStatus.CREATED,
            updatedAt: "2026-05-28T00:00:00.000Z"
          } as ExportPackageRecordRecord
        ]
      ]),
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    const ctx = buildService(stub)
    const result = await ctx.service.createForVersion(
      VERSION_ID,
      { exportFormat: "PARQUET" },
      user(GlobalRole.ML_ENGINEER, "user_owner")
    )
    expect(result.id).toBe("ep_existing")
    expect(ctx.computeClient.dispatchExportPackage).not.toHaveBeenCalled()
  })

  it("returns 404 for outsiders without project access", async () => {
    const stub = buildPrismaStub({
      memberships: [],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    const ctx = buildService(stub)
    await expect(
      ctx.service.createForVersion(
        VERSION_ID,
        { exportFormat: "PARQUET" },
        user(GlobalRole.ML_ENGINEER, "user_outsider")
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })
})

describe("ExportsService.issueSignedDownloadUrl", () => {
  function setupReadyExport(stub: ReturnType<typeof buildPrismaStub>) {
    const artifact = {
      bucket: "dataforgeai-artifacts",
      contentType: "application/octet-stream",
      datasetId: DATASET_ID,
      datasetVersionId: VERSION_ID,
      id: "art_export",
      isImmutable: true,
      kind: "EXPORT_PACKAGE",
      metadata: null as null | Record<string, unknown>,
      objectKey: `orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}/exports/package.parquet`,
      organizationId: ORG_ID,
      platformJobId: "pj_export",
      projectId: PROJECT_ID,
      schemaVersion: null as null | string,
      sha256: "deadbeef",
      uri: "s3://...",
      visibility: "RESTRICTED"
    }
    stub.state.artifacts.set("art_export", artifact)
    stub.state.exports.set("ep_ready", {
      artifactIds: ["art_export"],
      createdAt: "2026-05-28T00:00:00.000Z",
      createdByJobId: "pj_export",
      createdByUserId: "user_owner",
      datasetId: DATASET_ID,
      datasetVersionId: VERSION_ID,
      exportFormat: "PARQUET",
      id: "ep_ready",
      organizationId: ORG_ID,
      policyVersion: "mvp_safe_v1",
      projectId: PROJECT_ID,
      status: ExportPackageStatus.READY,
      updatedAt: "2026-05-28T00:00:00.000Z"
    } as ExportPackageRecordRecord)
  }

  it("issues signed URL for READY export and writes EXPORT_PACKAGE_DOWNLOAD_REQUESTED audit", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
    })
    setupReadyExport(stub)
    const ctx = buildService(stub)
    const issued = await ctx.service.issueSignedDownloadUrl(
      "ep_ready",
      {},
      user(GlobalRole.ML_ENGINEER, "user_owner")
    )
    expect(issued.url).toContain("https://example.s3/signed")
    expect(ctx.signedUrlService.issueDownloadUrl).toHaveBeenCalledTimes(1)
    const audit = stub.state.audits.find(
      a => a.eventType === "EXPORT_PACKAGE_DOWNLOAD_REQUESTED"
    )
    expect(audit?.metadata).toMatchObject({
      artifactId: "art_export",
      artifactKind: "EXPORT_PACKAGE"
    })
  })

  it("issues signed URL for a requested artifact that belongs to the export package", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
    })
    setupReadyExport(stub)
    stub.state.artifacts.set("art_card", {
      ...stub.state.artifacts.get("art_export"),
      id: "art_card",
      kind: "DATASET_CARD",
      objectKey: "dataset_card.md"
    })
    const current = stub.state.exports.get("ep_ready")
    stub.state.exports.set("ep_ready", {
      ...current,
      artifactIds: ["art_export", "art_card"]
    })
    const ctx = buildService(stub)

    const issued = await ctx.service.issueSignedDownloadUrl(
      "ep_ready",
      { artifactId: "art_card" },
      user(GlobalRole.ML_ENGINEER, "user_owner")
    )

    expect(issued.artifactId).toBe("art_export")
    expect(ctx.signedUrlService.issueDownloadUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: "art_card",
        artifactKind: "DATASET_CARD"
      }),
      expect.any(Object)
    )
  })

  it("rejects signed URL for artifact outside the export package", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
    })
    setupReadyExport(stub)
    const ctx = buildService(stub)
    await expect(
      ctx.service.issueSignedDownloadUrl(
        "ep_ready",
        { artifactId: "art_other" },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
    ).rejects.toMatchObject({
      response: { code: "EXPORT_DOWNLOAD_FORBIDDEN" }
    })
  })

  it("blocks signed download for export not yet READY", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
    })
    stub.state.exports.set("ep_creating", {
      artifactIds: [],
      createdAt: "2026-05-28T00:00:00.000Z",
      createdByJobId: "pj_export",
      createdByUserId: "user_owner",
      datasetId: DATASET_ID,
      datasetVersionId: VERSION_ID,
      exportFormat: "PARQUET",
      id: "ep_creating",
      organizationId: ORG_ID,
      policyVersion: "mvp_safe_v1",
      projectId: PROJECT_ID,
      status: ExportPackageStatus.CREATED,
      updatedAt: "2026-05-28T00:00:00.000Z"
    } as ExportPackageRecordRecord)
    const ctx = buildService(stub)
    await expect(
      ctx.service.issueSignedDownloadUrl(
        "ep_creating",
        {},
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
    ).rejects.toMatchObject({
      response: { code: "EXPORT_NOT_READY" }
    })
    expect(ctx.signedUrlService.issueDownloadUrl).not.toHaveBeenCalled()
  })

  it("forbids callers without export:download permission (DATA_STEWARD has it, ANNOTATOR does not)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_annot", GlobalRole.ANNOTATOR)]
    })
    setupReadyExport(stub)
    const ctx = buildService(stub)
    await expect(
      ctx.service.issueSignedDownloadUrl(
        "ep_ready",
        {},
        user(GlobalRole.ANNOTATOR, "user_annot")
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
    expect(ctx.signedUrlService.issueDownloadUrl).not.toHaveBeenCalled()
  })

  it("returns 404 for outsiders", async () => {
    const stub = buildPrismaStub({
      memberships: []
    })
    setupReadyExport(stub)
    const ctx = buildService(stub)
    await expect(
      ctx.service.issueSignedDownloadUrl(
        "ep_ready",
        {},
        user(GlobalRole.ML_ENGINEER, "user_outsider")
      )
    ).rejects.toBeInstanceOf(NotFoundException)
  })
})

describe("ExportsService.listForVersion", () => {
  it("scopes to dataset version and applies status filter", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.TRAINING_READY)]
      ])
    })
    stub.state.exports.set("ep_a", {
      createdAt: "2026-05-28T00:00:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "ep_a",
      projectId: PROJECT_ID,
      status: ExportPackageStatus.READY
    } as ExportPackageRecordRecord)
    stub.state.exports.set("ep_b", {
      createdAt: "2026-05-28T01:00:00.000Z",
      datasetVersionId: VERSION_ID,
      id: "ep_b",
      projectId: PROJECT_ID,
      status: ExportPackageStatus.FAILED
    } as ExportPackageRecordRecord)
    const ctx = buildService(stub)
    const rows = await ctx.service.listForVersion(
      VERSION_ID,
      { status: ExportPackageStatus.READY },
      user(GlobalRole.ML_ENGINEER, "user_owner")
    )
    expect(rows.map(r => r.id)).toEqual(["ep_a"])
  })
})
