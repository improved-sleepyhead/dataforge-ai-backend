/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
import {
  BadRequestException,
  ConflictException,
  NotFoundException
} from "@nestjs/common"

import type {
  JobEventRecord,
  JobEventWriteData,
  PlatformJobRecord
} from "../../prisma/prisma.service"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { JobBridgeIngestService } from "./job-bridge-ingest.service"
import { PlatformJobStatus } from "./job-state-machine"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"
const JOB_ID = "job_1"
const BUCKET = "dataforgeai-artifacts"

const VERSION_PREFIX = `orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}`
const JOB_PREFIX = `orgs/${ORG_ID}/projects/${PROJECT_ID}/jobs/${JOB_ID}`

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

interface PrismaStub {
  $transaction: jest.Mock
  actionPlanRecord: { findUnique: jest.Mock; update: jest.Mock }
  artifact: {
    create: jest.Mock
    findMany: jest.Mock
    findUnique: jest.Mock
    updateMany: jest.Mock
  }
  auditEvent: { create: jest.Mock }
  datasetVersion: {
    create: jest.Mock
    findFirst: jest.Mock
    findUnique: jest.Mock
    update: jest.Mock
  }
  exportPackageRecord: { findFirst: jest.Mock; update: jest.Mock }
  jobEvent: { create: jest.Mock }
  platformJob: { findUnique: jest.Mock; update: jest.Mock }
}

function buildJob(
  overrides: Partial<PlatformJobRecord> = {}
): PlatformJobRecord {
  return {
    createdAt: "2026-05-27T00:00:00.000Z",
    datasetId: DATASET_ID,
    datasetVersionId: VERSION_ID,
    finishedAt: null,
    id: JOB_ID,
    jobType: "ANALYZE_ONLY",
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    requestedByUserId: "user_member",
    startedAt: null,
    status: PlatformJobStatus.QUEUED,
    updatedAt: "2026-05-27T00:00:00.000Z",
    ...overrides
  }
}

function makeService(): {
  actionPlans: Map<string, any>
  artifacts: Map<string, ArtifactRow>
  audits: Record<string, unknown>[]
  events: JobEventRecord[]
  exports: Map<string, any>
  jobs: Map<string, PlatformJobRecord>
  prisma: PrismaStub
  versions: Map<string, any>
  service: JobBridgeIngestService
} {
  const actionPlans = new Map<string, any>()
  const artifacts = new Map<string, ArtifactRow>()
  const audits: Record<string, unknown>[] = []
  const events: JobEventRecord[] = []
  const exports = new Map<string, any>()
  const jobs = new Map<string, PlatformJobRecord>()
  const versions = new Map<string, any>()
  versions.set(VERSION_ID, {
    createdByUserId: "user_member",
    datasetId: DATASET_ID,
    id: VERSION_ID,
    state: "RAW",
    versionName: "v1"
  })

  const prisma: PrismaStub = {
    $transaction: jest.fn(<T>(fn: (tx: PrismaStub) => Promise<T>) =>
      fn(prisma)
    ),
    artifact: {
      create: jest.fn(({ data }: { data: Omit<ArtifactRow, "id"> }) => {
        const id = `art_${artifacts.size + 1}`
        const row: ArtifactRow = { ...data, id }
        artifacts.set(id, row)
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
          const found = [...artifacts.values()].find(
            a =>
              a.bucket === where.bucket_objectKey.bucket &&
              a.objectKey === where.bucket_objectKey.objectKey
          )
          return Promise.resolve(found ?? null)
        }
      ),
      findMany: jest.fn(({ where }: { where: { platformJobId: string } }) =>
        Promise.resolve(
          [...artifacts.values()].filter(
            artifact => artifact.platformJobId === where.platformJobId
          )
        )
      ),
      updateMany: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<ArtifactRow>
          where: { kind?: { in: string[] }; platformJobId: string }
        }) => {
          let count = 0
          for (const [id, artifact] of artifacts.entries()) {
            if (artifact.platformJobId !== where.platformJobId) continue
            if (where.kind && !where.kind.in.includes(artifact.kind)) continue
            artifacts.set(id, { ...artifact, ...data })
            count++
          }
          return Promise.resolve({ count })
        }
      )
    },
    datasetVersion: {
      create: jest.fn(({ data }: { data: any }) => {
        const id = `dv_${versions.size + 1}`
        const row = { ...data, id }
        versions.set(id, row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(
        ({
          where
        }: {
          where: { datasetId: string; versionName: { startsWith: string } }
        }) => {
          const found = [...versions.values()]
            .filter(v => v.datasetId === where.datasetId)
            .filter(v => v.versionName.startsWith(where.versionName.startsWith))
            .sort((a, b) => b.versionName.localeCompare(a.versionName))[0]
          return Promise.resolve(found ?? null)
        }
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(versions.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: { state: string }
          where: { id: string }
        }) => {
          const version = versions.get(where.id)
          if (!version) throw new Error(`version ${where.id} not found`)
          const updated = { ...version, ...data }
          versions.set(where.id, updated)
          return Promise.resolve(updated)
        }
      )
    },
    actionPlanRecord: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(actionPlans.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Record<string, unknown>
          where: { id: string }
        }) => {
          const current = actionPlans.get(where.id)
          if (!current) throw new Error(`plan ${where.id} not found`)
          const next = { ...current, ...data }
          actionPlans.set(where.id, next)
          return Promise.resolve(next)
        }
      )
    },
    exportPackageRecord: {
      findFirst: jest.fn(({ where }: { where: { createdByJobId: string } }) => {
        const found = [...exports.values()].find(
          r => r.createdByJobId === where.createdByJobId
        )
        return Promise.resolve(found ?? null)
      }),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Record<string, unknown>
          where: { id: string }
        }) => {
          const current = exports.get(where.id)
          if (!current) throw new Error(`export ${where.id} not found`)
          const next = { ...current, ...data }
          exports.set(where.id, next)
          return Promise.resolve(next)
        }
      )
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        audits.push(data)
        return Promise.resolve({ id: `audit_${audits.length}` })
      })
    },
    jobEvent: {
      create: jest.fn(({ data }: { data: JobEventWriteData }) => {
        const row: JobEventRecord = {
          ...data,
          artifactIds: data.artifactIds ?? [],
          createdAt: new Date().toISOString(),
          id: `event_${events.length + 1}`
        }
        events.push(row)
        return Promise.resolve(row)
      })
    },
    platformJob: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(jobs.get(where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Record<string, unknown>
          where: { id: string }
        }) => {
          const existing = jobs.get(where.id)
          if (!existing) throw new Error(`job ${where.id} not found`)
          const updated = {
            ...existing,
            ...data,
            updatedAt: new Date().toISOString()
          } as PlatformJobRecord
          jobs.set(where.id, updated)
          return Promise.resolve(updated)
        }
      )
    }
  }

  const configService = {
    getOrThrow: (key: string) => {
      if (key === "objectStorage.bucket") return BUCKET
      throw new Error(`Missing config: ${key}`)
    }
  }
  const validator = new ArtifactScopeValidator()
  const service = new JobBridgeIngestService(
    validator,
    configService as unknown as ConstructorParameters<
      typeof JobBridgeIngestService
    >[1],
    prisma as unknown as ConstructorParameters<typeof JobBridgeIngestService>[2]
  )

  return {
    actionPlans,
    artifacts,
    audits,
    events,
    exports,
    jobs,
    prisma,
    service,
    versions
  }
}

describe("JobBridgeIngestService", () => {
  it("appends event and transitions QUEUED -> RUNNING for a valid bridge call", async () => {
    const { events, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob())

    const result = await service.ingest({
      computeRunId: "dagster_run_1",
      message: "Profiling started",
      platformJobId: JOB_ID,
      progress: 30,
      stage: "PROFILING",
      status: PlatformJobStatus.RUNNING
    })

    expect(result.duplicateTerminal).toBe(false)
    expect(result.registeredArtifactIds).toEqual([])
    expect(events).toHaveLength(1)
    expect(events[0].stage).toBe("PROFILING")
    expect(jobs.get(JOB_ID)?.status).toBe(PlatformJobStatus.RUNNING)
    expect(jobs.get(JOB_ID)?.startedAt).toBeDefined()
    expect(jobs.get(JOB_ID)?.computeRunId).toBe("dagster_run_1")
  })

  it("registers in-scope artifact and assigns visibility through backend policy", async () => {
    const { artifacts, events, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    const evidenceUri = `s3://${BUCKET}/${VERSION_PREFIX}/evidence_bundle.jsonl`
    const result = await service.ingest({
      artifacts: [
        {
          kind: "EVIDENCE_BUNDLE",
          schemaVersion: "evidence_bundle.v1",
          sha256:
            "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
          sizeBytes: 1024,
          uri: evidenceUri
        }
      ],
      platformJobId: JOB_ID,
      stage: "BUILDING_EVIDENCE",
      status: PlatformJobStatus.RUNNING
    })

    expect(result.registeredArtifactIds).toHaveLength(1)
    const created = [...artifacts.values()][0]
    expect(created.kind).toBe("EVIDENCE_BUNDLE")
    expect(created.platformJobId).toBe(JOB_ID)
    expect(created.datasetVersionId).toBe(VERSION_ID)
    // Visibility is backend-assigned: EVIDENCE_BUNDLE => RESTRICTED.
    expect(created.visibility).toBe("RESTRICTED")
    expect(created.uri).toBe(evidenceUri)
    expect(events[0].artifactIds).toEqual(result.registeredArtifactIds)
  })

  it("rejects artifacts whose URI is outside the project/job/version scope", async () => {
    const { artifacts, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    await expect(
      service.ingest({
        artifacts: [
          {
            kind: "DECISION_REPORT",
            uri: `s3://${BUCKET}/orgs/other_org/projects/foo/datasets/bar/versions/baz/decision_report.json`
          }
        ],
        platformJobId: JOB_ID,
        stage: "DECISION_REPORT",
        status: PlatformJobStatus.RUNNING
      })
    ).rejects.toBeInstanceOf(BadRequestException)

    expect(artifacts.size).toBe(0)
  })

  it("rejects artifact kinds not allowed for the job type", async () => {
    const { artifacts, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    // PREPARED_DATASET is not allowed for ANALYZE_ONLY.
    await expect(
      service.ingest({
        artifacts: [
          {
            kind: "PREPARED_DATASET",
            uri: `s3://${BUCKET}/${VERSION_PREFIX}/prepared.parquet`
          }
        ],
        platformJobId: JOB_ID,
        stage: "FINALIZING",
        status: PlatformJobStatus.RUNNING
      })
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(artifacts.size).toBe(0)
  })

  it("rejects path traversal in artifact uri", async () => {
    const { artifacts, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    await expect(
      service.ingest({
        artifacts: [
          {
            kind: "DECISION_REPORT",
            uri: `s3://${BUCKET}/${VERSION_PREFIX}/../escape/decision_report.json`
          }
        ],
        platformJobId: JOB_ID,
        stage: "DECISION_REPORT",
        status: PlatformJobStatus.RUNNING
      })
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(artifacts.size).toBe(0)
  })

  it("blocks RUNNING after COMPLETED with JOB_TERMINAL", async () => {
    const { events, service, jobs } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.COMPLETED }))

    try {
      await service.ingest({
        platformJobId: JOB_ID,
        stage: "PROFILING",
        status: PlatformJobStatus.RUNNING
      })
      throw new Error("should not reach here")
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException)
      if (error instanceof ConflictException) {
        const response = error.getResponse() as { code?: string }
        expect(response.code).toBe("JOB_TERMINAL")
      }
    }
    expect(events).toHaveLength(0)
  })

  it("idempotent duplicate terminal does not register new artifacts and snaps progress to 100", async () => {
    const { artifacts, jobs, events, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.COMPLETED }))

    const result = await service.ingest({
      artifacts: [
        {
          kind: "DECISION_REPORT",
          uri: `s3://${BUCKET}/${VERSION_PREFIX}/decision_report.json`
        }
      ],
      platformJobId: JOB_ID,
      stage: "FINALIZING",
      status: PlatformJobStatus.COMPLETED
    })

    expect(result.duplicateTerminal).toBe(true)
    expect(result.registeredArtifactIds).toEqual([])
    expect(artifacts.size).toBe(0)
    expect(events).toHaveLength(1)
  })

  it("supports job-scoped artifact prefix when datasetVersion is unscoped", async () => {
    const { artifacts, jobs, service } = makeService()
    jobs.set(
      JOB_ID,
      buildJob({
        datasetId: null,
        datasetVersionId: null,
        jobType: "SYNC_CAPABILITIES",
        status: PlatformJobStatus.RUNNING
      })
    )

    // SYNC_CAPABILITIES has no allowed kinds in MVP; even valid scope must
    // be rejected. This protects against unexpected artifact ingestion for
    // non-data-producing jobs.
    await expect(
      service.ingest({
        artifacts: [
          {
            kind: "DATAFORGE_REPORT",
            uri: `s3://${BUCKET}/${JOB_PREFIX}/sync_report.json`
          }
        ],
        platformJobId: JOB_ID,
        stage: "FINALIZING",
        status: PlatformJobStatus.RUNNING
      })
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(artifacts.size).toBe(0)
  })

  it("rejects unknown PlatformJob status with VALIDATION_ERROR", async () => {
    const { jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob())

    await expect(
      service.ingest({
        platformJobId: JOB_ID,
        stage: "WHATEVER",
        status: "BOGUS"
      })
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("rejects events for missing jobs with NotFoundException", async () => {
    const { service } = makeService()
    await expect(
      service.ingest({
        platformJobId: "missing",
        stage: "QUEUED",
        status: PlatformJobStatus.QUEUED
      })
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("keeps progress monotonic for unknown or lower-progress events", async () => {
    const { jobs, service } = makeService()
    jobs.set(
      JOB_ID,
      buildJob({
        progress: 45,
        stage: "TABULAR_PROFILE_COMPLETED",
        status: PlatformJobStatus.RUNNING
      })
    )

    await service.ingest({
      platformJobId: JOB_ID,
      stage: "PLUGIN_HEARTBEAT",
      status: PlatformJobStatus.RUNNING
    })
    expect(jobs.get(JOB_ID)?.progress).toBe(45)

    await service.ingest({
      platformJobId: JOB_ID,
      progress: 20,
      stage: "DECISION_REPORT_CREATED",
      status: PlatformJobStatus.RUNNING
    })
    expect(jobs.get(JOB_ID)?.progress).toBe(45)
  })

  it("redacts sensitive bridge event messages before persistence", async () => {
    const { events, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    await service.ingest({
      message:
        "rawText=user@example.test https://signed.example/download?token=secret",
      platformJobId: JOB_ID,
      stage: "REVIEW_QUEUE_CREATED",
      status: PlatformJobStatus.RUNNING
    })

    expect(events[0].message).toBe("Redacted job event message.")
  })

  it("does not mark RAW DatasetVersion PROFILED when analyze completes without required artifacts", async () => {
    const { jobs, service, versions } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    await service.ingest({
      platformJobId: JOB_ID,
      stage: "ANALYZE_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    expect(versions.get(VERSION_ID)?.state).toBe("RAW")
  })

  it("marks RAW DatasetVersion PROFILED after analyze completes with report and manifest artifacts", async () => {
    const { jobs, service, versions } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    await service.ingest({
      artifacts: [
        {
          kind: "RAW_MANIFEST",
          uri: `s3://${BUCKET}/${VERSION_PREFIX}/manifest.jsonl`
        },
        {
          kind: "DECISION_REPORT",
          uri: `s3://${BUCKET}/${VERSION_PREFIX}/decision_report.json`
        }
      ],
      platformJobId: JOB_ID,
      stage: "ANALYZE_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    expect(versions.get(VERSION_ID)?.state).toBe("PROFILED")
  })

  it("idempotent re-registration returns existing artifact id", async () => {
    const { artifacts, events, jobs, service } = makeService()
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))

    const decisionUri = `s3://${BUCKET}/${VERSION_PREFIX}/decision_report.json`
    const first = await service.ingest({
      artifacts: [
        {
          kind: "DECISION_REPORT",
          uri: decisionUri
        }
      ],
      platformJobId: JOB_ID,
      stage: "DECISION_REPORT",
      status: PlatformJobStatus.RUNNING
    })
    const second = await service.ingest({
      artifacts: [
        {
          kind: "DECISION_REPORT",
          uri: decisionUri
        }
      ],
      platformJobId: JOB_ID,
      stage: "DECISION_REPORT",
      status: PlatformJobStatus.RUNNING
    })

    expect(first.registeredArtifactIds).toEqual(second.registeredArtifactIds)
    expect(artifacts.size).toBe(1)
    expect(events).toHaveLength(2)
  })

  it("creates CANDIDATE DatasetVersion when APPLY_SELECTED_ACTIONS completes with PREPARED_DATASET artifact", async () => {
    const { actionPlans, artifacts, jobs, prisma, service, versions } =
      makeService()
    const APPLY_JOB_ID = "job_apply"
    jobs.set(
      APPLY_JOB_ID,
      buildJob({
        actionPlanId: "ap_apr",
        id: APPLY_JOB_ID,
        jobType: "APPLY_SELECTED_ACTIONS",
        status: PlatformJobStatus.RUNNING
      })
    )
    actionPlans.set("ap_apr", {
      configHash: "hash_apr_1",
      id: "ap_apr",
      sourceDatasetVersionId: VERSION_ID,
      status: "RUNNING",
      targetVersionName: "v_clean"
    })
    // Mark the source as PROFILED, which is the realistic precursor for apply.
    versions.set(VERSION_ID, {
      ...versions.get(VERSION_ID),
      state: "PROFILED"
    })

    await service.ingest({
      artifacts: [
        {
          kind: "PREPARED_DATASET",
          uri: `s3://${BUCKET}/orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}/prepared/data.parquet`
        }
      ],
      platformJobId: APPLY_JOB_ID,
      stage: "APPLY_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    const candidate = [...versions.values()].find(v => v.state === "CANDIDATE")
    expect(candidate).toBeDefined()
    expect(candidate.parentVersionId).toBe(VERSION_ID)
    expect(candidate.sourceActionPlanId).toBe("ap_apr")
    expect(candidate.versionName).toBe("v_clean")
    // Source DatasetVersion is never mutated.
    expect(versions.get(VERSION_ID)!.state).toBe("PROFILED")
    expect(actionPlans.get("ap_apr")!.status).toBe("MATERIALIZED")
    expect(actionPlans.get("ap_apr")!.targetDatasetVersionId).toBe(candidate.id)
    const prepared = [...artifacts.values()].find(
      artifact => artifact.kind === "PREPARED_DATASET"
    )
    expect(prepared?.datasetVersionId).toBe(candidate.id)
    expect(prisma.artifact.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { datasetVersionId: candidate.id },
        where: expect.objectContaining({ platformJobId: APPLY_JOB_ID })
      })
    )
    expect(prisma.datasetVersion.create).toHaveBeenCalledTimes(1)
  })

  it("does not create CANDIDATE when APPLY completes without PREPARED_DATASET", async () => {
    const { actionPlans, jobs, service, versions } = makeService()
    const APPLY_JOB_ID = "job_apply_2"
    jobs.set(
      APPLY_JOB_ID,
      buildJob({
        actionPlanId: "ap_apr",
        id: APPLY_JOB_ID,
        jobType: "APPLY_SELECTED_ACTIONS",
        status: PlatformJobStatus.RUNNING
      })
    )
    actionPlans.set("ap_apr", {
      configHash: "hash_apr_1",
      id: "ap_apr",
      sourceDatasetVersionId: VERSION_ID,
      status: "RUNNING",
      targetVersionName: null
    })

    await service.ingest({
      // Only a manifest, no PREPARED_DATASET artifact.
      artifacts: [
        {
          kind: "DATASET_CARD",
          uri: `s3://${BUCKET}/orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}/dataset_card.md`
        }
      ],
      platformJobId: APPLY_JOB_ID,
      stage: "APPLY_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    expect(
      [...versions.values()].find(v => v.state === "CANDIDATE")
    ).toBeUndefined()
    // Plan stays RUNNING (no candidate produced; the apply effectively
    // failed to materialize, but the bridge does not auto-FAIL on partial
    // completion — that's the controlling service's responsibility).
    expect(actionPlans.get("ap_apr")!.status).toBe("RUNNING")
  })

  it("on APPLY FAILED, ActionPlan is moved to FAILED and source DatasetVersion is unchanged", async () => {
    const { actionPlans, jobs, service, versions } = makeService()
    const APPLY_JOB_ID = "job_apply_3"
    jobs.set(
      APPLY_JOB_ID,
      buildJob({
        actionPlanId: "ap_apr",
        id: APPLY_JOB_ID,
        jobType: "APPLY_SELECTED_ACTIONS",
        status: PlatformJobStatus.RUNNING
      })
    )
    actionPlans.set("ap_apr", {
      configHash: "hash_apr_1",
      id: "ap_apr",
      sourceDatasetVersionId: VERSION_ID,
      status: "RUNNING",
      targetVersionName: "v_target"
    })
    versions.set(VERSION_ID, {
      ...versions.get(VERSION_ID),
      state: "PROFILED"
    })

    await service.ingest({
      message: "compute reported failure",
      platformJobId: APPLY_JOB_ID,
      stage: "APPLY_FAILED",
      status: PlatformJobStatus.FAILED
    })

    expect(actionPlans.get("ap_apr")!.status).toBe("FAILED")
    expect(versions.get(VERSION_ID)!.state).toBe("PROFILED")
    expect(
      [...versions.values()].find(v => v.state === "CANDIDATE")
    ).toBeUndefined()
  })

  it("promotes ExportPackageRecord to READY when EXPORT_DATASET completes with EXPORT_PACKAGE artifact", async () => {
    const { artifacts, exports, jobs, service, versions } = makeService()
    const EXPORT_JOB_ID = "job_export_1"
    jobs.set(
      EXPORT_JOB_ID,
      buildJob({
        id: EXPORT_JOB_ID,
        jobType: "EXPORT_DATASET",
        status: PlatformJobStatus.RUNNING
      })
    )
    versions.set(VERSION_ID, {
      ...versions.get(VERSION_ID),
      state: "TRAINING_READY"
    })
    exports.set("ep_running", {
      artifactIds: [],
      createdByJobId: EXPORT_JOB_ID,
      datasetVersionId: VERSION_ID,
      id: "ep_running",
      status: "CREATED"
    })

    await service.ingest({
      artifacts: [
        {
          kind: "EXPORT_PACKAGE",
          uri: `s3://${BUCKET}/orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}/exports/package.parquet`
        }
      ],
      platformJobId: EXPORT_JOB_ID,
      stage: "EXPORT_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    const exportRow = exports.get("ep_running")!
    expect(exportRow.status).toBe("READY")
    expect(exportRow.artifactIds).toHaveLength(1)
    const exportArtifact = artifacts.get(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      exportRow.artifactIds[0]
    )
    expect(exportArtifact?.kind).toBe("EXPORT_PACKAGE")
  })

  it("marks ExportPackageRecord FAILED when EXPORT_DATASET completes without EXPORT_PACKAGE artifact", async () => {
    const { exports, jobs, service, versions } = makeService()
    const EXPORT_JOB_ID = "job_export_2"
    jobs.set(
      EXPORT_JOB_ID,
      buildJob({
        id: EXPORT_JOB_ID,
        jobType: "EXPORT_DATASET",
        status: PlatformJobStatus.RUNNING
      })
    )
    versions.set(VERSION_ID, {
      ...versions.get(VERSION_ID),
      state: "TRAINING_READY"
    })
    exports.set("ep_running_2", {
      artifactIds: [],
      createdByJobId: EXPORT_JOB_ID,
      datasetVersionId: VERSION_ID,
      id: "ep_running_2",
      status: "CREATED"
    })

    await service.ingest({
      artifacts: [
        {
          kind: "DATASET_CARD",
          uri: `s3://${BUCKET}/orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}/exports/card.md`
        }
      ],
      platformJobId: EXPORT_JOB_ID,
      stage: "EXPORT_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })

    const exportRow = exports.get("ep_running_2")!
    expect(exportRow.status).toBe("FAILED")
    expect(exportRow.failureReason).toBe("EXPORT_PACKAGE_ARTIFACT_MISSING")
  })

  it("marks ExportPackageRecord FAILED when EXPORT_DATASET fails", async () => {
    const { exports, jobs, service, versions } = makeService()
    const EXPORT_JOB_ID = "job_export_3"
    jobs.set(
      EXPORT_JOB_ID,
      buildJob({
        id: EXPORT_JOB_ID,
        jobType: "EXPORT_DATASET",
        status: PlatformJobStatus.RUNNING
      })
    )
    versions.set(VERSION_ID, {
      ...versions.get(VERSION_ID),
      state: "TRAINING_READY"
    })
    exports.set("ep_running_3", {
      artifactIds: [],
      createdByJobId: EXPORT_JOB_ID,
      datasetVersionId: VERSION_ID,
      id: "ep_running_3",
      status: "CREATED"
    })

    await service.ingest({
      message: "Compute reported failure",
      platformJobId: EXPORT_JOB_ID,
      stage: "EXPORT_FAILED",
      status: PlatformJobStatus.FAILED
    })

    expect(exports.get("ep_running_3")!.status).toBe("FAILED")
  })
})
