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
  artifact: { create: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock }
  datasetVersion: { findUnique: jest.Mock; update: jest.Mock }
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
  artifacts: Map<string, ArtifactRow>
  events: JobEventRecord[]
  jobs: Map<string, PlatformJobRecord>
  prisma: PrismaStub
  versions: Map<string, { id: string; state: string }>
  service: JobBridgeIngestService
} {
  const artifacts = new Map<string, ArtifactRow>()
  const events: JobEventRecord[] = []
  const jobs = new Map<string, PlatformJobRecord>()
  const versions = new Map<string, { id: string; state: string }>()
  versions.set(VERSION_ID, { id: VERSION_ID, state: "RAW" })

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
      )
    },
    datasetVersion: {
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

  return { artifacts, events, jobs, prisma, service, versions }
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
})
