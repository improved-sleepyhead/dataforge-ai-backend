#!/usr/bin/env node
/**
 * Local helper for the e2e suite (TASK-030).
 *
 * Spins up a throwaway PostgreSQL 16 container so the e2e suite has a real
 * database to talk to. Backend e2e MUST run against real PostgreSQL (not a
 * mocked Prisma) per acceptance criterion #1.
 *
 * Usage:
 *   node scripts/test-e2e-postgres.js up
 *   node scripts/test-e2e-postgres.js down
 *
 * Environment variables (optional overrides):
 *   E2E_POSTGRES_PORT        host port to expose (default 55432)
 *   E2E_POSTGRES_CONTAINER   container name (default dataforge-e2e-pg)
 *   E2E_POSTGRES_IMAGE       image tag (default postgres:16-alpine)
 *
 * The script intentionally does NOT run `prisma migrate deploy` — that
 * already happens in `test/global-setup.ts` so the same flow works in
 * Jenkins where the PostgreSQL service comes from the pod template.
 */
const { spawnSync } = require("node:child_process")
const path = require("node:path")

const PORT = process.env.E2E_POSTGRES_PORT || "55432"
const CONTAINER = process.env.E2E_POSTGRES_CONTAINER || "dataforge-e2e-pg"
const IMAGE = process.env.E2E_POSTGRES_IMAGE || "postgres:16-alpine"

function run(cmd, args, opts = {}) {
	return spawnSync(cmd, args, { stdio: "inherit", ...opts })
}

function up() {
	const existing = spawnSync("docker", [
		"ps",
		"-a",
		"--filter",
		`name=${CONTAINER}`,
		"--format",
		"{{.Names}}"
	])
	const stdout = String(existing.stdout || "").trim()
	if (stdout === CONTAINER) {
		console.log(
			`Container ${CONTAINER} already exists; restarting it to ensure a clean state.`
		)
		run("docker", ["rm", "-f", CONTAINER])
	}
	const result = run("docker", [
		"run",
		"--rm",
		"-d",
		"-p",
		`${PORT}:5432`,
		"-e",
		"POSTGRES_PASSWORD=postgres",
		"-e",
		"POSTGRES_USER=postgres",
		"-e",
		"POSTGRES_DB=dataforge_e2e",
		"--name",
		CONTAINER,
		IMAGE
	])
	if (result.status !== 0) {
		console.error(
			`Failed to start ${CONTAINER}. Make sure Docker is installed and running.`
		)
		process.exit(result.status ?? 1)
	}
	// Wait for PostgreSQL to accept connections.
	for (let i = 0; i < 30; i += 1) {
		const ready = spawnSync("docker", [
			"exec",
			CONTAINER,
			"pg_isready",
			"-U",
			"postgres"
		])
		if (ready.status === 0) {
			const url = `postgresql://postgres:postgres@127.0.0.1:${PORT}/dataforge_e2e?schema=public`
			console.log(
				`PostgreSQL is ready.\n` +
					`Use this DATABASE_URL_E2E for tests:\n  ${url}`
			)
			return
		}
		const wait = spawnSync("sleep", ["1"])
		if (wait.status !== 0) break
	}
	console.error(
		`PostgreSQL ${CONTAINER} did not become ready in 30s; check container logs.`
	)
	process.exit(1)
}

function down() {
	const result = run("docker", ["rm", "-f", CONTAINER])
	if (result.status !== 0) {
		console.error(`Failed to stop ${CONTAINER}.`)
		process.exit(result.status ?? 1)
	}
	console.log(`Stopped ${CONTAINER}.`)
}

const action = process.argv[2]
if (action === "up") up()
else if (action === "down") down()
else {
	const scriptName = path.relative(process.cwd(), __filename)
	console.error(`Usage: node ${scriptName} {up|down}`)
	process.exit(2)
}
