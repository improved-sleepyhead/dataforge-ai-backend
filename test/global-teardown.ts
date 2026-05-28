/**
 * Jest global teardown.
 *
 * Database lifecycle is operator-owned (the ephemeral PostgreSQL container is
 * started outside of jest), so teardown is a no-op aside from ensuring node
 * exits cleanly. Per-test cleanup of rows happens in the e2e suite itself.
 */
export default function globalTeardown(): void {
  // Intentionally empty.
}
