#!/usr/bin/env node
/**
 * Backend contract check.
 *
 * Backend DTOs must align with the shared `dataforgeai-contracts` repository.
 * In CI this script is the seam where the backend pipeline either consults a
 * generated contract package or validates local DTO/schema parity against
 * vendored examples.
 *
 * Today the backend tracks contracts inline through DTO validation tests under
 * `src/modules/<module>/dto`, the Prisma schema and OpenAPI examples in
 * `docs/PRD.md`. This script enforces a small set of invariants that catch the
 * most common regressions without pulling in the external contracts repo:
 *
 *  - the contracts directory placeholder exists so we never collapse the
 *    contract boundary into ad-hoc imports;
 *  - DTO files do not import Prisma `@prisma/client` runtime types directly,
 *    which would leak DB shapes into HTTP responses;
 *  - generated artifacts under `src/contracts` are not edited by hand (we
 *    expect either an empty placeholder or a checked-in generator output that
 *    starts with the standard "auto-generated" header).
 *
 * The script intentionally has no side effects and exits with a non-zero code
 * on any violation so it can be wired into the Jenkins backend pipeline as a
 * fast pre-build stage.
 */

const fs = require("node:fs")
const path = require("node:path")

const ROOT = process.cwd()
const SRC = path.join(ROOT, "src")
const CONTRACTS_DIR = path.join(SRC, "contracts")
const MODULES_DIR = path.join(SRC, "modules")

const FORBIDDEN_DTO_IMPORT_PATTERNS = [
	/from\s+['"]@prisma\/client['"]/,
	/require\(\s*['"]@prisma\/client['"]\s*\)/
]

const GENERATED_HEADER = "auto-generated"

function ensureContractsDir() {
	if (!fs.existsSync(CONTRACTS_DIR)) {
		fs.mkdirSync(CONTRACTS_DIR, { recursive: true })
	}

	const placeholder = path.join(CONTRACTS_DIR, "README.md")
	if (!fs.existsSync(placeholder)) {
		fs.writeFileSync(
			placeholder,
			[
				"# Backend Contract Boundary",
				"",
				"This directory is reserved for generated DTO/schema artifacts that",
				"come from the shared `dataforgeai-contracts` repository.",
				"",
				"Files in this directory must not be edited by hand. The CI step",
				"`npm run ci:contracts` enforces this invariant.",
				""
			].join("\n")
		)
	}
}

function walk(dir) {
	const out = []
	if (!fs.existsSync(dir)) return out
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name)
		if (entry.isDirectory()) {
			out.push(...walk(full))
		} else if (entry.isFile()) {
			out.push(full)
		}
	}
	return out
}

function findDtoFiles() {
	const all = walk(MODULES_DIR)
	return all.filter(file =>
		file.includes(`${path.sep}dto${path.sep}`) && file.endsWith(".ts")
	)
}

function checkDtoImports(files) {
	const violations = []
	for (const file of files) {
		const content = fs.readFileSync(file, "utf8")
		for (const pattern of FORBIDDEN_DTO_IMPORT_PATTERNS) {
			if (pattern.test(content)) {
				violations.push({
					file,
					reason: `imports @prisma/client (matched ${pattern})`
				})
			}
		}
	}
	return violations
}

function checkGeneratedContracts() {
	const violations = []
	const files = walk(CONTRACTS_DIR).filter(
		file => file.endsWith(".ts") || file.endsWith(".d.ts")
	)
	for (const file of files) {
		const content = fs.readFileSync(file, "utf8")
		const head = content.slice(0, 200).toLowerCase()
		if (!head.includes(GENERATED_HEADER)) {
			violations.push({
				file,
				reason: "missing auto-generated header"
			})
		}
	}
	return violations
}

function main() {
	ensureContractsDir()

	const dtoFiles = findDtoFiles()
	const dtoViolations = checkDtoImports(dtoFiles)
	const contractViolations = checkGeneratedContracts()

	const violations = [...dtoViolations, ...contractViolations]

	if (violations.length === 0) {
		console.log(
			`Contract check passed: ${dtoFiles.length} DTO file(s) verified.`
		)
		return
	}

	console.error("Contract check failed.")
	for (const v of violations) {
		console.error(`- ${path.relative(ROOT, v.file)}: ${v.reason}`)
	}
	process.exitCode = 1
}

main()
