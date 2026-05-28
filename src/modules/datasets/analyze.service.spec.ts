/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import { ConflictException, ForbiddenException } from "@nestjs/common"
import type { ConfigService } from "@nestjs/config"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { ComputeClientService } from "../compute/compute-client.service"
import {
  ComputeErrorCode,
  ComputeServiceError
} from "../compute/compute-errors"
import type { ComputeHttpClient } from "../compute/compute-http"
import { ComputeSignatureService } from "../compute/compute-signature.service"
import { JobBridgeIngestService } from "../jobs/job-bridge-ingest.service"
import { JobEventService } from "../jobs/job-event.service"
import { PlatformJobStatus } from "../jobs/job-state-machine"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { AnalyzeService } from "./analyze.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"
const BUCKET = "dataforgeai-artifacts"
const VERSION_PREFIX = `orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}`

const project = {
  id: PROJECT_ID,
  organizationId: ORG_ID,
  policyVersion: "banking_strict_v1",
  riskProfile: "banking_strict"
}
const dataset = {
  id: DATASET_ID,
  projectId: PROJECT_ID
}

interface VersionRow {
  createdByUserId: string
  datasetId: string
  id: string
  state: string
  versionName: string
}

interface PlatformJobRow {
  computeRunId: null | string
  createdAt: string
  datasetId: null | string
  datasetVersionId: null | string
  errorCode: null | string
  errorMessage: null | string
  finishedAt: null | string
  id: string
  idempotencyKey: null | string
  jobType: string
  organizationId: string
  progress: null | number
  projectId: string
  requestedByUserId: string
  retryable: boolean | null
  stage: null | string
  startedAt: null | string
  status: string
  stepCount: null | number
  stepIndex: null | number
  updatedAt: string
}

interface JobEventRow {
  artifactIds: string[]
  createdAt: string
  id: string
  message: null | string
  payload: null | Record<string, unknown>
  platformJobId: string
  progress: null | number
  stage: string
  status: string
  stepCount: null | number
  stepIndex: null | number
}

interface ArtifactRow {
  bucket: string
  datasetId: null | string
  datasetVersionId: null | string
  id: string
  kind: string
  objectKey: string
  organizationId: string
  platformJobId: null | string
  projectId: string
  schemaVersion: null | string
  sha256: null | string
  uri: string
  visibility: string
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

function buildState(): {
  artifacts: ArtifactRow[]
  audits: Record<string, unknown>[]
  events: JobEventRow[]
  jobs: PlatformJobRow[]
  memberships: {
    id: string
    organizationId: string
    projectId: null | string
    role: string
    userId: string
  }[]
  versions: VersionRow[]
} {
  return {
    artifacts: [
      {
        bucket: BUCKET,
        datasetId: DATASET_ID,
        datasetVersionId: VERSION_ID,
        id: "art_raw_1",
        kind: "RAW_ARCHIVE",
        objectKey: `${VERSION_PREFIX}/raw.zip`,
        organizationId: ORG_ID,
        platformJobId: null,
        projectId: PROJECT_ID,
        schemaVersion: null,
        sha256:
          "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
        uri: `s3://${BUCKET}/${VERSION_PREFIX}/raw.zip`,
        visibility: "PUBLIC_WITHIN_PROJECT"
      }
    ],
    audits: [],
    events: [],
    jobs: [],
    memberships: [
      {
        id: "m_member",
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        role: GlobalRole.ML_ENGINEER,
        userId: memberUser.id
      },
      {
        id: "m_viewer",
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        role: GlobalRole.VIEWER,
        userId: viewerUser.id
      }
    ],
    versions: [
      {
        createdByUserId: memberUser.id,
        datasetId: DATASET_ID,
        id: VERSION_ID,
        state: DatasetVersionState.RAW,
        versionName: "v1"
      }
    ]
  }
}

function makePrismaStub(state: ReturnType<typeof buildState>) {
  type PrismaStub = any
  const prisma: PrismaStub = {
    $transaction: jest.fn(<T>(fn: (tx: PrismaStub) => Promise<T>) =>
      fn(prisma)
    ),
    artifact: {
      create: jest.fn(({ data }: { data: Omit<ArtifactRow, "id"> }) => {
        const row: ArtifactRow = {
          ...data,
          id: `art_${state.artifacts.length + 1}`
        }
        state.artifacts.push(row)
        return Promise.resolve(row)
      }),
      findMany: jest.fn(
        ({
          where
        }: {
          where: {
            datasetVersionId?: string
            kind?: { in: string[] }
            platformJobId?: string
          }
        }) =>
          Promise.resolve(
            state.artifacts.filter(a => {
              if (
                where.datasetVersionId !== undefined &&
                a.datasetVersionId !== where.datasetVersionId
              ) {
                return false
              }
              if (
                where.platformJobId !== undefined &&
                a.platformJobId !== where.platformJobId
              ) {
                return false
              }
              if (where.kind && !where.kind.in.includes(a.kind)) return false
              return true
            })
          )
      ),
      findUnique: jest.fn(() => Promise.resolve(null))
    },
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(state.versions.find(v => v.id === where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<VersionRow>
          where: { id: string }
        }) => {
          const idx = state.versions.findIndex(v => v.id === where.id)
          if (idx === -1) throw new Error(`version ${where.id} not found`)
          state.versions[idx] = { ...state.versions[idx], ...data }
          return Promise.resolve(state.versions[idx])
        }
      )
    },
    jobEvent: {
      create: jest.fn(({ data }: { data: Partial<JobEventRow> }) => {
        const row: JobEventRow = {
          artifactIds: data.artifactIds ?? [],
          createdAt: new Date().toISOString(),
          id: `event_${state.events.length + 1}`,
          message: data.message ?? null,
          payload: data.payload ?? null,
          platformJobId: data.platformJobId,
          progress: data.progress ?? null,
          stage: data.stage,
          status: data.status,
          stepCount: data.stepCount ?? null,
          stepIndex: data.stepIndex ?? null
        }
        state.events.push(row)
        return Promise.resolve(row)
      }),
      findMany: jest.fn(() => Promise.resolve([]))
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const userId = where.userId as string
        if (where.projectId === null) {
          return Promise.resolve(
            state.memberships.filter(
              m => m.projectId === null && m.userId === userId
            )
          )
        }
        if (typeof where.projectId === "string") {
          return Promise.resolve(
            state.memberships.filter(
              m => m.projectId === where.projectId && m.userId === userId
            )
          )
        }
        return Promise.resolve(
          state.memberships.filter(m => m.userId === userId)
        )
      })
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data)
        return Promise.resolve({ id: `audit_${state.audits.length}` })
      })
    },
    platformJob: {
      create: jest.fn(({ data }: { data: Partial<PlatformJobRow> }) => {
        const row: PlatformJobRow = {
          computeRunId: data.computeRunId ?? null,
          createdAt: new Date().toISOString(),
          datasetId: data.datasetId ?? null,
          datasetVersionId: data.datasetVersionId ?? null,
          errorCode: null,
          errorMessage: null,
          finishedAt: null,
          id: `pj_${state.jobs.length + 1}`,
          idempotencyKey: data.idempotencyKey ?? null,
          jobType: data.jobType,
          organizationId: data.organizationId,
          progress: null,
          projectId: data.projectId,
          requestedByUserId: data.requestedByUserId,
          retryable: null,
          stage: null,
          startedAt: null,
          status: data.status ?? PlatformJobStatus.QUEUED,
          stepCount: null,
          stepIndex: null,
          updatedAt: new Date().toISOString()
        }
        state.jobs.push(row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(
        ({
          where
        }: {
          where: {
            datasetVersionId: string
            jobType: string
            status?: { in: string[] }
          }
        }) => {
          const found = state.jobs.find(
            j =>
              j.datasetVersionId === where.datasetVersionId &&
              j.jobType === where.jobType &&
              (where.status?.in.includes(j.status) ?? true)
          )
          return Promise.resolve(found ?? null)
        }
      ),
      findUnique: jest.fn(
        ({
          where
        }: {
          where: {
            id?: string
            projectId_idempotencyKey?: {
              idempotencyKey: string
              projectId: string
            }
          }
        }) => {
          if (where.projectId_idempotencyKey) {
            const key = where.projectId_idempotencyKey
            const found = state.jobs.find(
              j =>
                j.idempotencyKey === key.idempotencyKey &&
                j.projectId === key.projectId
            )
            return Promise.resolve(found ?? null)
          }
          if (where.id) {
            return Promise.resolve(
              state.jobs.find(j => j.id === where.id) ?? null
            )
          }
          return Promise.resolve(null)
        }
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<PlatformJobRow>
          where: { id: string }
        }) => {
          const idx = state.jobs.findIndex(j => j.id === where.id)
          if (idx === -1) throw new Error(`job ${where.id} not found`)
          state.jobs[idx] = {
            ...state.jobs[idx],
            ...data,
            updatedAt: new Date().toISOString()
          }
          return Promise.resolve(state.jobs[idx])
        }
      )
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? project : null)
      )
    }
  }

  return prisma
}

function buildServices(prisma: ReturnType<typeof makePrismaStub>) {
  const config = {
    get: (key: string) => {
      if (key === "app.apiPrefix") return "api/v1"
      return undefined
    },
    getOrThrow: (key: string) => {
      switch (key) {
        case "compute.baseUrl":
          return "http://compute"
        case "compute.healthTimeoutMs":
          return 5_000
        case "compute.jobTimeoutMs":
          return 30_000
        case "compute.serviceIdentity":
          return "dataforgeai-backend"
        case "compute.signingSecret":
          return "compute-test-secret"
        case "objectStorage.bucket":
          return BUCKET
        default:
          throw new Error(`Missing config: ${key}`)
      }
    }
  } as unknown as ConfigService

  const projectPermissions = new ProjectWorkspacePermissionService(
    prisma as unknown as ConstructorParameters<
      typeof ProjectWorkspacePermissionService
    >[0]
  )
  const workflowPermissions = new DatasetWorkflowPermissionService(
    projectPermissions
  )
  const jobEventService = new JobEventService(
    prisma as unknown as ConstructorParameters<typeof JobEventService>[0]
  )
  const signature = new ComputeSignatureService(config)
  const httpClient: { send: jest.Mock } = {
    send: jest.fn(() =>
      Promise.resolve({
        body: JSON.stringify({
          compute_run_id: "dagster_run_1",
          platform_job_id: "pj_1",
          status: "ACCEPTED"
        }),
        headers: {},
        status: 202
      })
    )
  }
  const computeClient = new ComputeClientService(
    config,
    signature,
    httpClient as unknown as ComputeHttpClient
  )
  const bridge = new JobBridgeIngestService(
    new ArtifactScopeValidator(),
    config,
    prisma as unknown as ConstructorParameters<typeof JobBridgeIngestService>[2]
  )
  const analyzeService = new AnalyzeService(
    computeClient,
    config,
    jobEventService,
    prisma as unknown as ConstructorParameters<typeof AnalyzeService>[3],
    projectPermissions,
    workflowPermissions
  )
  return { analyzeService, bridge, computeClient, httpClient, jobEventService }
}

describe("AnalyzeService", () => {
  it("creates a QUEUED ANALYZE_ONLY job, dispatches to compute, and transitions to RUNNING with computeRunId", async () => {
    const state = buildState()
    const prisma = makePrismaStub(state)
    const { analyzeService, httpClient } = buildServices(prisma)

    const response = await analyzeService.analyze(VERSION_ID, {}, memberUser)

    expect(response).toEqual({
      alreadyActive: false,
      datasetVersionId: VERSION_ID,
      jobId: state.jobs[0].id,
      jobType: "ANALYZE_ONLY",
      status: PlatformJobStatus.RUNNING
    })
    expect(state.jobs).toHaveLength(1)
    expect(state.jobs[0].computeRunId).toBe("dagster_run_1")

    // Initial QUEUED + ANALYZE_STARTED RUNNING events written.
    expect(state.events.map(e => e.stage)).toEqual([
      "QUEUED",
      "ANALYZE_STARTED"
    ])
    expect(state.events[1].status).toBe(PlatformJobStatus.RUNNING)

    // Compute call carried the signed analyze contract.
    expect(httpClient.send).toHaveBeenCalledTimes(1)
    const call = httpClient.send.mock.calls[0][0] as {
      body?: string
      url: string
    }
    expect(call.url).toBe("http://compute/internal/jobs/analyze")
    const body = call.body
      ? (JSON.parse(call.body) as Record<string, unknown>)
      : {}
    expect(body).toMatchObject({
      dataset_id: DATASET_ID,
      dataset_version_id: VERSION_ID,
      mode: "ANALYZE_ONLY",
      organization_id: ORG_ID,
      platform_job_id: state.jobs[0].id,
      project_id: PROJECT_ID,
      policy: {
        policy_version: "banking_strict_v1",
        risk_profile: "banking_strict"
      }
    })
    expect(
      Array.isArray((body as { source_artifacts?: unknown }).source_artifacts)
    ).toBe(true)
  })

  it("rejects analyze for users without dataset:analyze permission", async () => {
    const state = buildState()
    const prisma = makePrismaStub(state)
    const { analyzeService } = buildServices(prisma)

    await expect(
      analyzeService.analyze(VERSION_ID, {}, viewerUser)
    ).rejects.toBeInstanceOf(ForbiddenException)
    expect(state.jobs).toHaveLength(0)
  })

  it("returns the existing active analyze job when one is already in flight", async () => {
    const state = buildState()
    const prisma = makePrismaStub(state)
    const { analyzeService } = buildServices(prisma)

    const first = await analyzeService.analyze(VERSION_ID, {}, memberUser)
    const second = await analyzeService.analyze(VERSION_ID, {}, memberUser)

    expect(second.alreadyActive).toBe(true)
    expect(second.jobId).toBe(first.jobId)
    expect(state.jobs).toHaveLength(1)
  })

  it("honors idempotencyKey across calls", async () => {
    const state = buildState()
    const prisma = makePrismaStub(state)
    const { analyzeService } = buildServices(prisma)

    const first = await analyzeService.analyze(
      VERSION_ID,
      { idempotencyKey: "client-key-1" },
      memberUser
    )
    const second = await analyzeService.analyze(
      VERSION_ID,
      { idempotencyKey: "client-key-1" },
      memberUser
    )

    expect(second.alreadyActive).toBe(true)
    expect(second.jobId).toBe(first.jobId)
  })

  it("rejects analyze when no RAW_ARCHIVE artifact is registered", async () => {
    const state = buildState()
    state.artifacts.length = 0
    const prisma = makePrismaStub(state)
    const { analyzeService } = buildServices(prisma)

    await expect(
      analyzeService.analyze(VERSION_ID, {}, memberUser)
    ).rejects.toBeInstanceOf(ConflictException)
  })

  it("marks the job FAILED with stable error code when compute dispatch fails", async () => {
    const state = buildState()
    const prisma = makePrismaStub(state)
    const services = buildServices(prisma)
    services.httpClient.send.mockResolvedValue({
      body: "boom",
      headers: {},
      status: 503
    })

    await expect(
      services.analyzeService.analyze(VERSION_ID, {}, memberUser)
    ).rejects.toBeInstanceOf(ComputeServiceError)

    expect(state.jobs).toHaveLength(1)
    const job = state.jobs[0]
    expect(job.status).toBe(PlatformJobStatus.FAILED)
    expect(job.errorCode).toBe(ComputeErrorCode.COMPUTE_SERVICE_UNAVAILABLE)
    expect(job.retryable).toBe(true)
  })

  describe("step-based progress lifecycle through bridge", () => {
    it("advances PlatformJob progress at every stage and finalizes RAW->PROFILED on COMPLETED", async () => {
      const state = buildState()
      const prisma = makePrismaStub(state)
      const services = buildServices(prisma)
      const { analyzeService, bridge } = services

      const dispatch = await analyzeService.analyze(VERSION_ID, {}, memberUser)
      expect(state.versions[0].state).toBe(DatasetVersionState.RAW)

      const stages: Array<{
        expectedProgress: number
        stage: string
      }> = [
        { expectedProgress: 5, stage: "ANALYZE_STARTED" },
        { expectedProgress: 15, stage: "ARCHIVE_VALIDATED" },
        { expectedProgress: 25, stage: "RAW_MANIFEST_CREATED" },
        { expectedProgress: 45, stage: "TABULAR_PROFILE_COMPLETED" },
        { expectedProgress: 60, stage: "EVIDENCE_BUNDLE_CREATED" },
        { expectedProgress: 75, stage: "DECISION_REPORT_CREATED" },
        { expectedProgress: 90, stage: "REVIEW_QUEUE_CREATED" }
      ]

      for (const { expectedProgress, stage } of stages) {
        const result = await bridge.ingest({
          platformJobId: dispatch.jobId,
          stage,
          status: PlatformJobStatus.RUNNING
        })
        expect(result.job.progress).toBe(expectedProgress)
      }

      // Final ANALYZE_COMPLETED with COMPLETED status snaps to 100 and
      // moves the source RAW DatasetVersion to PROFILED.
      const final = await bridge.ingest({
        artifacts: [
          {
            kind: "RAW_MANIFEST",
            uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/manifest.jsonl"
          },
          {
            kind: "DECISION_REPORT",
            uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/decision_report.json"
          }
        ],
        platformJobId: dispatch.jobId,
        stage: "ANALYZE_COMPLETED",
        status: PlatformJobStatus.COMPLETED
      })
      expect(final.job.progress).toBe(100)
      expect(final.job.status).toBe(PlatformJobStatus.COMPLETED)
      const updatedVersion = state.versions.find(v => v.id === VERSION_ID)
      expect(updatedVersion?.state).toBe(DatasetVersionState.PROFILED)
    })

    it("does not promote DatasetVersion when ANALYZE_ONLY ends FAILED", async () => {
      const state = buildState()
      const prisma = makePrismaStub(state)
      const services = buildServices(prisma)
      const { analyzeService, bridge } = services

      const dispatch = await analyzeService.analyze(VERSION_ID, {}, memberUser)

      await bridge.ingest({
        platformJobId: dispatch.jobId,
        stage: "ARCHIVE_VALIDATED",
        status: PlatformJobStatus.RUNNING
      })
      await bridge.ingest({
        message: "Profiling failed",
        platformJobId: dispatch.jobId,
        stage: "ANALYZE_FAILED",
        status: PlatformJobStatus.FAILED
      })

      const updatedVersion = state.versions.find(v => v.id === VERSION_ID)
      expect(updatedVersion?.state).toBe(DatasetVersionState.RAW)
    })
  })
})
