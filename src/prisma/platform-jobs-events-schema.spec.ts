import { readFile } from "node:fs/promises"
import { join } from "node:path"

const repoRoot = process.cwd()
const migrationDir = join(
  repoRoot,
  "prisma/migrations/20260527000000_platform_jobs_events"
)

describe("platform jobs and job events Prisma schema", () => {
  let schema: string
  let migration: string

  beforeAll(async () => {
    const [schemaContent, migrationContent] = await Promise.all([
      readFile(join(repoRoot, "prisma/schema.prisma"), "utf8"),
      readFile(join(migrationDir, "migration.sql"), "utf8")
    ])
    schema = schemaContent
    migration = migrationContent
  })

  it("declares PlatformJob/JobEvent models and supporting enums", () => {
    expect(schema).toContain("model PlatformJob")
    expect(schema).toContain("model JobEvent")
    expect(schema).toContain("enum PlatformJobType")
    expect(schema).toContain("enum PlatformJobStatus")
  })

  it("PlatformJobType covers all required job kinds from PRD §4.2", () => {
    for (const value of [
      "ANALYZE_ONLY",
      "PREVIEW_ACTION_PLAN",
      "APPLY_SELECTED_ACTIONS",
      "EXPORT_DATASET",
      "IMPORT_REVIEW_RESULTS",
      "SYNC_CAPABILITIES"
    ]) {
      expect(schema).toContain(value)
    }
  })

  it("PlatformJobStatus covers state machine including CANCELLING", () => {
    for (const value of [
      "QUEUED",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "CANCELLED",
      "CANCELLING"
    ]) {
      expect(schema).toContain(value)
    }
  })

  it("PlatformJob keeps required scope, lifecycle and step-progress fields", () => {
    for (const fieldFragment of [
      "organizationId        String",
      "projectId             String",
      "datasetId             String?",
      "datasetVersionId      String?",
      "actionPlanId          String?",
      "jobType               PlatformJobType",
      "status                PlatformJobStatus",
      "stage                 String?",
      "progress              Int?",
      "stepIndex             Int?",
      "stepCount             Int?",
      "requestedByUserId     String",
      "idempotencyKey        String?",
      "computeRunId          String?",
      "requestPayloadSummary Json?",
      "errorCode             String?",
      "errorMessage          String?",
      "retryable             Boolean?",
      "startedAt             DateTime?",
      "finishedAt            DateTime?"
    ]) {
      expect(schema).toContain(fieldFragment)
    }
  })

  it("PlatformJob declares required indexes from PRD §15.5", () => {
    expect(schema).toContain("@@unique([projectId, idempotencyKey])")
    expect(schema).toContain("@@index([projectId, status, createdAt])")
    expect(schema).toContain("@@index([projectId, createdAt])")
    expect(schema).toContain("@@index([datasetVersionId, createdAt])")
    expect(schema).toContain("@@index([status, createdAt])")
    expect(schema).toContain("@@index([requestedByUserId, createdAt])")
    expect(schema).toContain("@@index([computeRunId])")
  })

  it("JobEvent is append-only metadata-only with stable ordering indexes", () => {
    for (const fragment of [
      "model JobEvent",
      "platformJobId String",
      "stage         String",
      "status        String",
      "progress      Int?",
      "stepIndex     Int?",
      "stepCount     Int?",
      "message       String?",
      "artifactIds   String[]    @default([])",
      "payload       Json?",
      "createdAt     DateTime    @default(now()) @db.Timestamptz",
      '@@map("job_events")'
    ]) {
      expect(schema).toContain(fragment)
    }
    expect(schema).toContain("@@index([platformJobId, createdAt])")
    expect(schema).toContain("@@index([platformJobId, status, createdAt])")
    // No updatedAt: events are immutable.
    const jobEventBlock = extractBlock(schema, "model JobEvent")
    expect(jobEventBlock).not.toContain("updatedAt")
  })

  it("PlatformJob and JobEvent have no raw PII columns", () => {
    const platformJobBlock = extractBlock(schema, "model PlatformJob")
    const jobEventBlock = extractBlock(schema, "model JobEvent")
    const forbidden = [
      "rawText",
      "rawCsv",
      "rawJsonl",
      "rawPayload",
      "fileBody",
      "rawPii",
      "ssn",
      "creditCard"
    ]
    for (const banned of forbidden) {
      expect(platformJobBlock).not.toContain(banned)
      expect(jobEventBlock).not.toContain(banned)
    }
  })

  it("encodes platform_jobs migration SQL with required types and constraints", () => {
    expect(migration).toMatch(/CREATE TYPE "PlatformJobType"/)
    expect(migration).toMatch(/CREATE TYPE "PlatformJobStatus"/)
    expect(migration).toMatch(/CREATE TABLE "platform_jobs"/)
    expect(migration).toMatch(/CREATE TABLE "job_events"/)
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "platform_jobs_projectId_idempotencyKey_key"/
    )
    expect(migration).toMatch(
      /CREATE INDEX "platform_jobs_projectId_status_createdAt_idx"/
    )
    expect(migration).toMatch(
      /CREATE INDEX "platform_jobs_datasetVersionId_createdAt_idx"/
    )
    expect(migration).toMatch(
      /CREATE INDEX "job_events_platformJobId_createdAt_idx"/
    )
    expect(migration).toMatch(
      /platform_jobs_organizationId_fkey.*REFERENCES "organizations"/s
    )
    expect(migration).toMatch(
      /platform_jobs_projectId_fkey.*REFERENCES "projects"/s
    )
    expect(migration).toMatch(
      /platform_jobs_datasetVersionId_fkey.*REFERENCES "dataset_versions"/s
    )
    expect(migration).toMatch(
      /platform_jobs_requestedByUserId_fkey.*REFERENCES "users"/s
    )
    expect(migration).toMatch(
      /job_events_platformJobId_fkey.*REFERENCES "platform_jobs"/s
    )
    expect(migration).toMatch(
      /artifacts_platformJobId_fkey.*REFERENCES "platform_jobs"/s
    )
    expect(migration).toMatch(
      /dataset_versions_createdByJobId_fkey.*REFERENCES "platform_jobs"/s
    )
  })
})

/**
 * Returns the substring of the schema corresponding to a single Prisma model
 * block, starting from the header line and ending at the closing brace.
 */
function extractBlock(schema: string, header: string): string {
  const start = schema.indexOf(header)
  if (start === -1) throw new Error(`Block ${header} not found`)
  let depth = 0
  for (let i = start; i < schema.length; i++) {
    const ch = schema[i]
    if (ch === "{") depth++
    else if (ch === "}") {
      depth--
      if (depth === 0) {
        return schema.slice(start, i + 1)
      }
    }
  }
  throw new Error(`Unterminated block ${header}`)
}
