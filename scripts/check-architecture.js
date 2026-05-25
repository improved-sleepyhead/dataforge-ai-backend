const fs = require('node:fs')
const path = require('node:path')

const SRC_DIR = path.join(process.cwd(), 'src')

const ALLOWED_ROOT_DIRECTORIES = new Set([
	'common',
	'config',
	'contracts',
	'modules',
	'prisma'
])

const FORBIDDEN_FEATURE_DIRECTORIES = new Set([
	'action-plans',
	'approvals',
	'artifacts',
	'audit',
	'auth',
	'capabilities',
	'compute',
	'datasets',
	'exports',
	'jobs',
	'organizations',
	'projects',
	'reports',
	'upload-sessions',
	'user'
])

function listRootDirectories() {
	if (!fs.existsSync(SRC_DIR)) {
		throw new Error('src directory is missing')
	}

	return fs
		.readdirSync(SRC_DIR, { withFileTypes: true })
		.filter(entry => entry.isDirectory())
		.map(entry => entry.name)
		.sort()
}

function main() {
	const rootDirectories = listRootDirectories()
	const forbiddenDirectories = rootDirectories.filter(directory =>
		FORBIDDEN_FEATURE_DIRECTORIES.has(directory)
	)
	const unsupportedDirectories = rootDirectories.filter(
		directory =>
			!ALLOWED_ROOT_DIRECTORIES.has(directory) &&
			!FORBIDDEN_FEATURE_DIRECTORIES.has(directory)
	)

	if (forbiddenDirectories.length > 0 || unsupportedDirectories.length > 0) {
		console.error('Architecture check failed.')
		console.error(
			'Feature modules must live under src/modules/*, not directly under src/.'
		)

		if (forbiddenDirectories.length > 0) {
			console.error(
				`Forbidden root feature directories: ${forbiddenDirectories.join(', ')}`
			)
		}

		if (unsupportedDirectories.length > 0) {
			console.error(
				`Unsupported root src directories: ${unsupportedDirectories.join(', ')}`
			)
		}

		console.error(
			`Allowed root src directories: ${[...ALLOWED_ROOT_DIRECTORIES].sort().join(', ')}`
		)
		process.exitCode = 1
		return
	}

	console.log('Architecture check passed: feature modules live in src/modules/*.')
}

main()
