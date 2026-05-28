/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { BadRequestException, ForbiddenException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionLifecycleService } from "./dataset-version-lifecycle.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"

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

function buildVersion(
  state: DatasetVersionState,
  id = VERSION_ID
): DatasetVersionRecord {
  return {
    createdAt: "2026-05-28T00:00:00.000Z",
    createdByJobId: null,
    createdByUserId: "user_owner",
    datasetId: DATASET_ID,
    decisionPolicyVersion: null,
    id,
    inputManifestHash: null,
    outputManifestHash: null,
    parentVersionId: null,
    policyVersion: null,
    sourceActionPlanId: null,
    state,
    summary: null,
    updatedAt: "2026-05-28T00:00:00.000Z",
    versionName: id
  }
}

interface FakeState {
  audits: AuditEventWriteData[]
  memberships: MembershipRecord[]
  projects: Map<string, ProjectRecord>
  datasets: Map<string, DatasetRecord>
  versions: Map<string, DatasetVersionRecord>
}

function buildPrismaStub(initial: Partial<FakeState>) {
  const state: FakeState = {
    audits: initial.audits ?? [],
    datasets: initial.datasets ?? new Map([[dataset.id, dataset]]),
    memberships: initial.memberships ?? [],
    projects: initial.projects ?? new Map([[project.id, project]]),
    versions: initial.versions ?? new Map()
  }
  let nextAuditId = 1
  const stub = {
    state,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn(stub),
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
        Promise.resolve(state.datasets.get(where.id) ?? null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.versions.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<DatasetVersionRecord>
          where: { id: string }
        }) => {
          const current = state.versions.get(where.id)
          if (!current) throw new Error(`version ${where.id} not found`)
          const next = {
            ...current,
            ...data,
            updatedAt: new Date().toISOString()
          } as DatasetVersionRecord
          state.versions.set(where.id, next)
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

function user(role: GlobalRole, id = "user_steward"): CurrentUserPayload {
  return { email: `${id}@test`, id, name: id, role } as CurrentUserPayload
}

function buildService(stub: ReturnType<typeof buildPrismaStub>) {
  const permissions = new ProjectWorkspacePermissionService(stub as never)
  const workflowPermissions = new DatasetWorkflowPermissionService(permissions)
  return new DatasetVersionLifecycleService(
    stub as never,
    permissions,
    workflowPermissions
  )
}

describe("DatasetVersionLifecycleService.promote", () => {
  it("REVIEW_REQUIRED -> APPROVED with audit", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.REVIEW_REQUIRED)]
      ])
    })
    const service = buildService(stub)
    const updated = await service.promote(
      VERSION_ID,
      {},
      user(GlobalRole.DATA_STEWARD)
    )
    expect(updated.state).toBe(DatasetVersionState.APPROVED)
    const audit = stub.state.audits.find(
      a => a.eventType === "DATASET_VERSION_PROMOTED"
    )
    expect(audit?.metadata).toMatchObject({
      from: DatasetVersionState.REVIEW_REQUIRED,
      to: DatasetVersionState.APPROVED
    })
  })

  it("APPROVED -> TRAINING_READY with validation gates summary", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.APPROVED)]
      ])
    })
    const service = buildService(stub)
    const updated = await service.promote(
      VERSION_ID,
      {
        validationGatesPassed: true,
        validationGatesSummary: { coverage: 1.0, drift: false }
      },
      user(GlobalRole.DATA_STEWARD)
    )
    expect(updated.state).toBe(DatasetVersionState.TRAINING_READY)
    const stored = stub.state.versions.get(VERSION_ID)
    expect(stored.summary).toMatchObject({
      promotedFrom: DatasetVersionState.APPROVED,
      promotedTo: DatasetVersionState.TRAINING_READY,
      validationGatesSummary: { coverage: 1.0, drift: false }
    })
  })

  it("blocks RAW -> any promotion (returns DATASET_VERSION_STATE_CONFLICT)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([[VERSION_ID, buildVersion(DatasetVersionState.RAW)]])
    })
    const service = buildService(stub)
    await expect(
      service.promote(VERSION_ID, {}, user(GlobalRole.DATA_STEWARD))
    ).rejects.toMatchObject({
      response: { code: "DATASET_VERSION_STATE_CONFLICT" }
    })
  })

  it("blocks TRAINING_READY promotion when validationGatesPassed is false", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.APPROVED)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.promote(
        VERSION_ID,
        { validationGatesPassed: false },
        user(GlobalRole.DATA_STEWARD)
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("forbidden for callers without version:promote (VIEWER)", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_viewer", GlobalRole.VIEWER)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.APPROVED)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.promote(VERSION_ID, {}, user(GlobalRole.VIEWER, "user_viewer"))
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("returns 404 for callers with no project access", async () => {
    const stub = buildPrismaStub({
      memberships: [],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.APPROVED)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.promote(
        VERSION_ID,
        {},
        user(GlobalRole.ML_ENGINEER, "user_outsider")
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })
})

describe("DatasetVersionLifecycleService.reject", () => {
  it("CANDIDATE -> REJECTED with reason and audit", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.CANDIDATE)]
      ])
    })
    const service = buildService(stub)
    const updated = await service.reject(
      VERSION_ID,
      { reason: "Validation gate failed offline." },
      user(GlobalRole.DATA_STEWARD)
    )
    expect(updated.state).toBe(DatasetVersionState.REJECTED)
    const stored = stub.state.versions.get(VERSION_ID)
    expect(stored.summary).toMatchObject({
      rejectionReason: "Validation gate failed offline."
    })
    const audit = stub.state.audits.find(
      a => a.eventType === "DATASET_VERSION_REJECTED"
    )
    expect(audit?.metadata).toMatchObject({
      from: DatasetVersionState.CANDIDATE,
      to: DatasetVersionState.REJECTED
    })
  })

  it("requires reason", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.CANDIDATE)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.reject(
        VERSION_ID,
        { reason: "  " },
        user(GlobalRole.DATA_STEWARD)
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("blocks reject from terminal state EXPORTED with state-conflict", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.EXPORTED)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.reject(
        VERSION_ID,
        { reason: "late" },
        user(GlobalRole.DATA_STEWARD)
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })
})

describe("DatasetVersionLifecycleService.supersede", () => {
  it("CANDIDATE -> SUPERSEDED with replacement version", async () => {
    const replacementId = "dv_replacement"
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.CANDIDATE)],
        [
          replacementId,
          buildVersion(DatasetVersionState.PROFILED, replacementId)
        ]
      ])
    })
    const service = buildService(stub)
    const updated = await service.supersede(
      VERSION_ID,
      { replacementVersionId: replacementId, reason: "newer build" },
      user(GlobalRole.DATA_STEWARD)
    )
    expect(updated.state).toBe(DatasetVersionState.SUPERSEDED)
    const stored = stub.state.versions.get(VERSION_ID)
    expect(stored.summary).toMatchObject({
      replacementVersionId: replacementId,
      supersedeReason: "newer build"
    })
    const audit = stub.state.audits.find(
      a => a.eventType === "DATASET_VERSION_SUPERSEDED"
    )
    expect(audit?.metadata).toMatchObject({
      from: DatasetVersionState.CANDIDATE,
      replacementVersionId: replacementId
    })
  })

  it("rejects replacement from a different dataset", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.CANDIDATE)],
        [
          "dv_other",
          {
            ...buildVersion(DatasetVersionState.PROFILED, "dv_other"),
            datasetId: "dataset_other"
          } as DatasetVersionRecord
        ]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.supersede(
        VERSION_ID,
        { replacementVersionId: "dv_other" },
        user(GlobalRole.DATA_STEWARD)
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("rejects supersede from a terminal state with state-conflict", async () => {
    const stub = buildPrismaStub({
      memberships: [membership("user_steward", GlobalRole.DATA_STEWARD)],
      versions: new Map([
        [VERSION_ID, buildVersion(DatasetVersionState.SUPERSEDED)]
      ])
    })
    const service = buildService(stub)
    await expect(
      service.supersede(VERSION_ID, {}, user(GlobalRole.DATA_STEWARD))
    ).rejects.toBeInstanceOf(ForbiddenException)
  })
})
