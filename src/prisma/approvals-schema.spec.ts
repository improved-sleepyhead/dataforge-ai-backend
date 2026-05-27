import { readFile } from "node:fs/promises"
import { join } from "node:path"

const repoRoot = process.cwd()
const migrationDir = join(
  repoRoot,
  "prisma/migrations/20260528010000_approvals"
)

describe("approvals Prisma schema", () => {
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

  it("declares ApprovalRequest, ApprovalDecision and ApprovalStatus enum", () => {
    expect(schema).toContain("model ApprovalRequest")
    expect(schema).toContain("model ApprovalDecision")
    expect(schema).toContain("enum ApprovalStatus")
  })

  it("ApprovalStatus covers PRD §8.4 states", () => {
    for (const value of [
      "PENDING",
      "APPROVED",
      "REJECTED",
      "CANCELLED",
      "EXPIRED"
    ]) {
      expect(schema).toContain(value)
    }
  })

  it("ApprovalRequest carries scope, reason, configHash and required role", () => {
    for (const fragment of [
      "projectId           String",
      "actionPlanId        String?",
      "datasetVersionId    String?",
      "status              ApprovalStatus   @default(PENDING)",
      "reason              String",
      "riskSummary         Json?",
      "requiredRole        String",
      "policyVersion       String",
      "configHash          String",
      "requestedByUserId   String",
      "expiresAt           DateTime?",
      "decidedAt           DateTime?",
      "decidedByUserId     String?",
      "decidedDecisionId   String?          @unique"
    ]) {
      expect(schema).toContain(fragment)
    }
  })

  it("ApprovalDecision is append-only and tied to a single ApprovalRequest", () => {
    const block = extractBlock(schema, "model ApprovalDecision")
    expect(block).toContain("approvalRequestId   String")
    expect(block).toContain("decision            ApprovalStatus")
    expect(block).toContain("decidedByUserId     String")
    expect(block).toContain("policyVersion       String")
    expect(block).toContain("configHash          String")
    expect(block).toContain("createdAt           DateTime")
    // Append-only: no updatedAt.
    expect(block).not.toContain("updatedAt")
  })

  it("ActionPlanRecord links to ApprovalRequest via approvalRequestId", () => {
    expect(schema).toContain(
      'approvalRequest           ApprovalRequest? @relation("ActionPlanApprovalRequest", fields: [approvalRequestId]'
    )
  })

  it("declares required indexes on approval requests and decisions", () => {
    expect(schema).toContain(
      "@@index([projectId, status, createdAt])\n  @@index([actionPlanId])"
    )
    expect(schema).toContain("@@index([datasetVersionId])")
    expect(schema).toContain(
      "@@index([configHash])\n  @@index([requestedByUserId, createdAt])"
    )
    expect(schema).toContain("@@index([approvalRequestId, createdAt])")
    expect(schema).toContain("@@index([decidedByUserId, createdAt])")
  })

  it("approval models do not store raw PII, raw artifact bodies or signed URLs", () => {
    const requestBlock = extractBlock(schema, "model ApprovalRequest")
    const decisionBlock = extractBlock(schema, "model ApprovalDecision")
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
      expect(requestBlock).not.toContain(banned)
      expect(decisionBlock).not.toContain(banned)
    }
  })

  it("encodes approvals migration SQL with required types and constraints", () => {
    expect(migration).toMatch(/CREATE TYPE "ApprovalStatus"/)
    expect(migration).toMatch(/CREATE TABLE "approval_requests"/)
    expect(migration).toMatch(/CREATE TABLE "approval_decisions"/)
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "approval_requests_decidedDecisionId_key"/
    )
    expect(migration).toMatch(
      /approval_requests_projectId_status_createdAt_idx/
    )
    expect(migration).toMatch(
      /approval_decisions_approvalRequestId_createdAt_idx/
    )
    // FK approval_requests -> projects, users, decisions
    expect(migration).toMatch(/approval_requests_projectId_fkey/)
    expect(migration).toMatch(/approval_requests_requestedByUserId_fkey/)
    expect(migration).toMatch(/approval_requests_decidedDecisionId_fkey/)
    expect(migration).toMatch(/approval_decisions_approvalRequestId_fkey/)
    expect(migration).toMatch(/approval_decisions_decidedByUserId_fkey/)
    // FK action_plan_records.approvalRequestId now points at approval_requests
    expect(migration).toMatch(/action_plan_records_approvalRequestId_fkey/)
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
