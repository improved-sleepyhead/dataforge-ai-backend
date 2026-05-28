/**
 * Jest global setup for the backend e2e suite.
 *
 * The e2e suite uses a real PostgreSQL database (not mocked Prisma) so we
 * exercise the full NestJS happy path against the same migrations Jenkins
 * deploys. The database URL is taken from `DATABASE_URL_E2E` first (so CI can
 * point at its own ephemeral container) and falls back to `DATABASE_URL` for
 * local developer runs.
 *
 * The setup intentionally does NOT spawn a Postgres container itself - that
 * is the operator/CI's responsibility (see docs/CI.md and `npm run` examples
 * in README.md). The setup only validates that the database is reachable and
 * that all baseline migrations are applied before any test connects.
 */
import { spawnSync } from "node:child_process"

export default function globalSetup(): void {
  const url = process.env.DATABASE_URL_E2E ?? process.env.DATABASE_URL
  if (!url) {
    throw new Error(
      "E2E setup requires DATABASE_URL_E2E or DATABASE_URL to be set so Prisma can target the test database."
    )
  }

  process.env.DATABASE_URL = url

  // Ensure JWT secret exists; tests that issue tokens need it.
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = "e2e-test-secret"
  }

  // Compute service is mocked at the HTTP transport boundary, but config
  // validation still expects a base URL to be present.
  if (!process.env.COMPUTE_BASE_URL) {
    process.env.COMPUTE_BASE_URL = "http://compute.test.local"
  }
  if (!process.env.COMPUTE_SIGNING_SECRET) {
    process.env.COMPUTE_SIGNING_SECRET = "e2e-compute-signing-secret"
  }
  // Inbound status bridge signing secret. ServiceSignatureGuard reads this
  // straight from process.env, not from the config namespace.
  if (!process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET) {
    process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET =
      "e2e-internal-bridge-secret"
  }
  if (!process.env.INTERNAL_STATUS_BRIDGE_SERVICE_NAME) {
    process.env.INTERNAL_STATUS_BRIDGE_SERVICE_NAME = "dataforgeai-ml-service"
  }

  // Apply migrations idempotently. `prisma migrate deploy` is the same
  // command the deploy pipeline uses and is safe to re-run when the database
  // is already current.
  const result = spawnSync(
    "node",
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      env: process.env,
      stdio: "inherit"
    }
  )

  if (result.status !== 0) {
    throw new Error(
      `Prisma migrate deploy failed during e2e global-setup (exit ${result.status}). Make sure DATABASE_URL points at a reachable PostgreSQL.`
    )
  }
}
