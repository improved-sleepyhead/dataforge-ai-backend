import { readFile } from "node:fs/promises"
import { join } from "node:path"

describe("core metadata Prisma schema", () => {
  let migration: string
  let schema: string

  beforeAll(async () => {
    const [schemaContent, migrationContent] = await Promise.all([
      readFile(join(process.cwd(), "prisma/schema.prisma"), "utf8"),
      readFile(
        join(
          process.cwd(),
          "prisma/migrations/20260525000000_core_metadata/migration.sql"
        ),
        "utf8"
      )
    ])

    schema = schemaContent
    migration = migrationContent
  })

  it("defines core metadata models", () => {
    for (const modelName of [
      "Organization",
      "User",
      "Membership",
      "Project",
      "Dataset"
    ]) {
      expect(schema).toContain(`model ${modelName}`)
    }
  })

  it("defines MVP roles", () => {
    for (const role of [
      "ADMIN",
      "ML_ENGINEER",
      "DATA_STEWARD",
      "RISK_OFFICER",
      "ANNOTATOR",
      "VIEWER"
    ]) {
      expect(schema).toContain(role)
    }
  })

  it("defines required uniqueness constraints", () => {
    expect(schema).toContain("slug        String       @unique")
    expect(schema).toContain("@@unique([organizationId, slug])")
    expect(schema).toContain("@@unique([organizationId, projectId, userId])")
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "memberships_org_level_unique"'
    )
    expect(migration).toContain('WHERE "projectId" IS NULL')
  })
})
