# dataforge-ai-backend

## Architecture Boundary

Feature modules are allowed only under `src/modules/*`. The root `src/`
directory is reserved for bootstrap files and shared technical folders:
`common`, `config`, `contracts`, `modules`, and `prisma`.

Run `npm run architecture:check` before completing backend tasks. The check
fails if bounded feature folders such as `auth`, `user`, `datasets`, `projects`,
`artifacts`, `jobs`, `compute`, `action-plans`, `approvals`, `reports`,
`exports`, `capabilities`, or `organizations` are created directly under `src/`.

## Database Runtime Configuration

`DATABASE_URL` is required for backend runtime because PostgreSQL metadata is
owned by this NestJS control plane and accessed through Prisma. Application code
must not create PostgreSQL databases, run destructive migrations, or manage the
database lifecycle during bootstrap.

Local development mode:

```bash
DATABASE_URL="postgresql://user:password@localhost:5432/dataforgeai" npm run start:dev
npx prisma migrate dev
```

Local Kubernetes or kind/minikube rehearsal mode:

```text
DATABASE_URL is mounted from a Kubernetes Secret into the backend container.
DATABASE_RUNTIME_MODE=local-kubernetes
```

In local/dev, schema changes are applied with `prisma migrate dev`. In
stage/prod, migrations must run as a controlled job with `prisma migrate deploy`
before rolling out the backend image; the application container does not run
migrations automatically.

Prisma commands:

```bash
npm run prisma:validate
npm run prisma:generate
npm run prisma:migrate:dev      # local developer database only
npm run prisma:migrate:deploy   # controlled Kubernetes/Jenkins migration job
```

Feature modules import `PrismaModule` from `src/prisma/prisma.module.ts` and use
`PrismaService` from `src/prisma/prisma.service.ts`. They must not instantiate
`PrismaClient` directly.

`prisma:validate` and `prisma:generate` use a local schema-only placeholder URL
when `DATABASE_URL` is absent, because Prisma CLI requires the variable while it
parses the datasource. Runtime startup and migration commands still require the
real environment-specific `DATABASE_URL`.
