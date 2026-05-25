const { spawnSync } = require('node:child_process')

const SCHEMA_ONLY_DATABASE_URL =
	'postgresql://dataforge:dataforge@localhost:5432/dataforgeai'

if (!process.env.DATABASE_URL) {
	process.env.DATABASE_URL = SCHEMA_ONLY_DATABASE_URL
}

const args = process.argv.slice(2)
const result = spawnSync('prisma', args, {
	env: process.env,
	shell: process.platform === 'win32',
	stdio: 'inherit'
})

if (result.error) {
	console.error(result.error.message)
	process.exit(1)
}

process.exit(result.status ?? 1)
