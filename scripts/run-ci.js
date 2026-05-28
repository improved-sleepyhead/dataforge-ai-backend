#!/usr/bin/env node
/**
 * Local mirror of the backend Jenkins pipeline.
 *
 * The backend repo only owns build/test/contract/migration validation; it does
 * not own deployment manifests. This script keeps the local feedback loop
 * aligned with the Jenkins backend pipeline described in `docs/INFRA.md`:
 *
 *   architecture:check
 *   ci:contracts
 *   lint:check
 *   typecheck
 *   prisma:validate
 *   prisma:generate
 *   prisma:migrate:diff
 *   test:unit
 *   test:integration
 *   build
 *
 * It does not run Helm/Kustomize, kubectl or anything from
 * `dataforgeai-deploy`. Image build/scan/push happen in Jenkins where the
 * runtime registry credentials and signing keys live.
 */

const { spawnSync } = require("node:child_process")

const STAGES = [
	{ name: "architecture", command: "npm", args: ["run", "architecture:check"] },
	{ name: "contracts", command: "npm", args: ["run", "ci:contracts"] },
	{ name: "lint", command: "npm", args: ["run", "lint:check"] },
	{ name: "typecheck", command: "npm", args: ["run", "typecheck"] },
	{ name: "prisma:validate", command: "npm", args: ["run", "prisma:validate"] },
	{ name: "prisma:generate", command: "npm", args: ["run", "prisma:generate"] },
	{
		name: "prisma:migrate:diff",
		command: "npm",
		args: ["run", "prisma:migrate:diff"]
	},
	{ name: "test:unit", command: "npm", args: ["run", "test:unit"] },
	{ name: "test:integration", command: "npm", args: ["run", "test:integration"] },
	{ name: "build", command: "npm", args: ["run", "build"] }
]

function runStage(stage) {
	const startedAt = Date.now()
	console.log(`\n=== [ci] ${stage.name} ===`)
	const result = spawnSync(stage.command, stage.args, {
		stdio: "inherit",
		shell: process.platform === "win32",
		env: process.env
	})
	const duration = ((Date.now() - startedAt) / 1000).toFixed(1)
	if (result.status !== 0) {
		console.error(
			`[ci] stage "${stage.name}" failed after ${duration}s with exit ${result.status}`
		)
		return false
	}
	console.log(`[ci] stage "${stage.name}" passed in ${duration}s`)
	return true
}

function main() {
	const skip = new Set((process.env.CI_SKIP_STAGES ?? "").split(",").filter(Boolean))
	for (const stage of STAGES) {
		if (skip.has(stage.name)) {
			console.log(`[ci] skipping stage "${stage.name}" (CI_SKIP_STAGES)`) 
			continue
		}
		const ok = runStage(stage)
		if (!ok) {
			process.exitCode = 1
			return
		}
	}
	console.log("\n[ci] all stages passed")
}

main()
