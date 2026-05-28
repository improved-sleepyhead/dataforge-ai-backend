/**
 * Helpers for resetting the e2e PostgreSQL database between tests so each
 * spec sees a clean slate without re-running migrations on every test.
 */
import type { PrismaService } from "src/prisma/prisma.service"

const TABLES = [
  "audit_events",
  "job_events",
  "approval_decisions",
  "approval_requests",
  "action_plan_records",
  "platform_jobs",
  "export_package_records",
  "capability_snapshots",
  "artifacts",
  "upload_sessions",
  "dataset_versions",
  "datasets",
  "memberships",
  "projects",
  "organizations",
  "users"
]

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  // TRUNCATE ... CASCADE is the fastest reset path and respects foreign keys.
  // Quoting + RESTART IDENTITY keeps cuid/uuid columns untouched while still
  // resetting any sequence-backed defaults (Prisma uses cuid by default).
  const list = TABLES.map(name => `"${name}"`).join(", ")
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`
  )
}
