import { readFile } from "node:fs/promises"
import { join } from "node:path"

const repoRoot = process.cwd()
const migrationDir = join(
  repoRoot,
  "prisma/migrations/20260526000000_artifacts_upload_sessions"
)

describe("artifacts and upload sessions Prisma schema", () => {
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

  it("declares Artifact, UploadSession and supporting enums", () => {
    expect(schema).toContain("model Artifact")
    expect(schema).toContain("model UploadSession")
    expect(schema).toContain("enum ArtifactKind")
    expect(schema).toContain("enum ArtifactVisibility")
    expect(schema).toContain("enum UploadSessionStatus")
  })

  it("links DatasetVersion <-> Artifact and UploadSession <-> Artifact", () => {
    expect(schema).toMatch(/artifacts\s+Artifact\[]/)
    expect(schema).toMatch(/datasetVersion\s+DatasetVersion\?/)
    expect(schema).toContain('@relation("UploadSessionCompletedArtifact")')
    expect(schema).toMatch(/uploadSessions\s+UploadSession\[]/)
    expect(schema).toMatch(/requestedByUser\s+User/)
  })

  it("requires Artifact identity, scope and storage fields", () => {
    for (const field of [
      "kind              ArtifactKind",
      "uri               String",
      "bucket            String",
      "objectKey         String",
      "sha256            String?",
      "sizeBytes         BigInt?",
      "contentType       String?",
      "schemaVersion     String?",
      "visibility        ArtifactVisibility",
      "isImmutable       Boolean             @default(true)",
      "metadata          Json?"
    ]) {
      expect(schema).toContain(field)
    }
  })

  it("requires UploadSession lifecycle and target fields", () => {
    for (const field of [
      "status               UploadSessionStatus",
      "targetBucket         String",
      "targetObjectKey      String",
      "expectedContentType  String?",
      "expectedSizeBytes    BigInt?",
      "clientSha256         String?",
      "completedArtifactId  String?             @unique",
      "expiresAt            DateTime            @db.Timestamptz",
      "completedAt          DateTime?           @db.Timestamptz",
      "failureReason        String?"
    ]) {
      expect(schema).toContain(field)
    }
  })

  it("declares required uniqueness and indexes for artifacts", () => {
    expect(schema).toContain("@@unique([bucket, objectKey])")
    expect(schema).toContain("@@index([organizationId, projectId, createdAt])")
    expect(schema).toContain("@@index([datasetVersionId, kind])")
    expect(schema).toContain("@@index([platformJobId])")
    expect(schema).toContain("@@index([visibility])")
  })

  it("declares required uniqueness and indexes for upload sessions", () => {
    expect(schema).toContain("@@unique([targetBucket, targetObjectKey])")
    expect(schema).toContain("@@index([datasetId, status, createdAt])")
    expect(schema).toContain("@@index([requestedByUserId, createdAt])")
    expect(schema).toContain("@@index([status, expiresAt])")
  })

  it("encodes the migration SQL with required types and constraints", () => {
    expect(migration).toMatch(/CREATE TYPE "ArtifactKind"/)
    expect(migration).toMatch(/CREATE TYPE "ArtifactVisibility"/)
    expect(migration).toMatch(/CREATE TYPE "UploadSessionStatus"/)
    expect(migration).toMatch(/CREATE TABLE "artifacts"/)
    expect(migration).toMatch(/CREATE TABLE "upload_sessions"/)
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "artifacts_bucket_objectKey_key"/
    )
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "upload_sessions_targetBucket_targetObjectKey_key"/
    )
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "upload_sessions_completedArtifactId_key"/
    )
    expect(migration).toMatch(
      /artifacts_datasetVersionId_fkey.*REFERENCES "dataset_versions"/s
    )
    expect(migration).toMatch(
      /upload_sessions_completedArtifactId_fkey.*REFERENCES "artifacts"/s
    )
    expect(migration).toMatch(
      /upload_sessions_requestedByUserId_fkey.*REFERENCES "users"/s
    )
  })
})
