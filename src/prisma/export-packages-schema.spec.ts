import { readFile } from "node:fs/promises"
import { join } from "node:path"

const repoRoot = process.cwd()
const migrationDir = join(
  repoRoot,
  "prisma/migrations/20260528020000_export_packages"
)

describe("ExportPackageRecord Prisma schema", () => {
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

  it("declares ExportPackageRecord and ExportPackageStatus enum", () => {
    expect(schema).toContain("model ExportPackageRecord")
    expect(schema).toContain("enum ExportPackageStatus")
  })

  it("ExportPackageStatus covers PRD §3.9 / §4.3 states", () => {
    for (const value of ["CREATED", "PENDING", "READY", "FAILED", "BLOCKED"]) {
      expect(schema).toContain(value)
    }
  })

  it("ExportPackageRecord stores scope, lifecycle, format and artifact list", () => {
    for (const fragment of [
      "datasetVersionId    String",
      "createdByJobId      String?",
      "createdByUserId     String",
      "status              ExportPackageStatus @default(CREATED)",
      "exportFormat        String",
      "artifactIds         String[]            @default([])",
      "policyVersion       String",
      "blockedReason       String?",
      "failureReason       String?"
    ]) {
      expect(schema).toContain(fragment)
    }
  })

  it("declares required indexes on ExportPackageRecord", () => {
    expect(schema).toContain("@@index([projectId, status, createdAt])")
    expect(schema).toContain("@@index([datasetVersionId, createdAt])")
    expect(schema).toContain("@@index([createdByUserId, createdAt])")
    expect(schema).toContain("@@index([createdByJobId])")
  })

  it("does not store raw export payload columns", () => {
    const block = extractBlock(schema, "model ExportPackageRecord")
    for (const banned of [
      "rawText",
      "rawCsv",
      "rawJsonl",
      "rawPayload",
      "fileBody",
      "ssn",
      "creditCard",
      "signedUrl"
    ]) {
      expect(block).not.toContain(banned)
    }
  })

  it("encodes export migration SQL with required types and constraints", () => {
    expect(migration).toMatch(/CREATE TYPE "ExportPackageStatus"/)
    expect(migration).toMatch(/CREATE TABLE "export_package_records"/)
    expect(migration).toMatch(
      /export_package_records_projectId_status_createdAt_idx/
    )
    expect(migration).toMatch(
      /export_package_records_datasetVersionId_createdAt_idx/
    )
    expect(migration).toMatch(/export_package_records_datasetVersionId_fkey/)
    expect(migration).toMatch(/export_package_records_projectId_fkey/)
    expect(migration).toMatch(/export_package_records_createdByJobId_fkey/)
    expect(migration).toMatch(/export_package_records_createdByUserId_fkey/)
  })
})

function extractBlock(schema: string, header: string): string {
  const start = schema.indexOf(header)
  if (start === -1) {
    throw new Error(`Block ${header} not found in schema`)
  }
  const after = schema.slice(start)
  const end = after.indexOf("\n}\n")
  if (end === -1) {
    throw new Error(`Closing brace for ${header} not found`)
  }
  return after.slice(0, end + 3)
}
