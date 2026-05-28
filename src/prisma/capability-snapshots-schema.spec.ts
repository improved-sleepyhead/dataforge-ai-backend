import { readFile } from "node:fs/promises"
import { join } from "node:path"

const repoRoot = process.cwd()
const migrationDir = join(
  repoRoot,
  "prisma/migrations/20260528030000_capability_snapshots"
)

describe("CapabilitySnapshot Prisma schema", () => {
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

  it("declares CapabilitySnapshot model", () => {
    expect(schema).toContain("model CapabilitySnapshot")
  })

  it("CapabilitySnapshot stores scope, source and capabilities JSON", () => {
    for (const fragment of [
      "organizationId  String?",
      "projectId       String?",
      "source          String",
      "serviceVersion  String?",
      "capabilitiesJson Json"
    ]) {
      expect(schema).toContain(fragment)
    }
  })

  it("declares required indexes", () => {
    expect(schema).toContain("@@index([projectId, createdAt])")
    expect(schema).toContain("@@index([organizationId, createdAt])")
    expect(schema).toContain("@@index([source, createdAt])")
  })

  it("does not store raw PII columns", () => {
    const block = extractBlock(schema, "model CapabilitySnapshot")
    for (const banned of [
      "rawText",
      "rawCsv",
      "rawJsonl",
      "rawPayload",
      "ssn",
      "creditCard",
      "signedUrl"
    ]) {
      expect(block).not.toContain(banned)
    }
  })

  it("encodes capability snapshot migration with required FKs and indexes", () => {
    expect(migration).toMatch(/CREATE TABLE "capability_snapshots"/)
    expect(migration).toMatch(/capability_snapshots_projectId_createdAt_idx/)
    expect(migration).toMatch(
      /capability_snapshots_organizationId_createdAt_idx/
    )
    expect(migration).toMatch(/capability_snapshots_source_createdAt_idx/)
    expect(migration).toMatch(/capability_snapshots_organizationId_fkey/)
    expect(migration).toMatch(/capability_snapshots_projectId_fkey/)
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
