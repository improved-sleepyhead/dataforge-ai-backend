# dataforge-ai-backend

## Architecture Boundary

Feature modules are allowed only under `src/modules/*`. The root `src/`
directory is reserved for bootstrap files and shared technical folders:
`common`, `config`, `contracts`, `modules`, and `prisma`.

Run `npm run architecture:check` before completing backend tasks. The check
fails if bounded feature folders such as `auth`, `user`, `datasets`, `projects`,
`artifacts`, `jobs`, `compute`, `action-plans`, `approvals`, `reports`,
`exports`, `capabilities`, or `organizations` are created directly under `src/`.
