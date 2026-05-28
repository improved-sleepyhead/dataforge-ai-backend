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

## CI Pipeline

Backend CI is build/test only. Deployment manifests, Helm/Kustomize and
`prisma migrate deploy` jobs live in the `dataforgeai-deploy` repository.

Run the full local mirror of the Jenkins backend pipeline:

```bash
npm run ci:full
```

The mirror runs:

```text
architecture:check -> ci:contracts -> lint:check -> typecheck ->
prisma:validate -> prisma:generate -> prisma:migrate:diff ->
test:unit -> test:integration -> build
```

### Repository ownership

- `dataforgeai-backend` owns: source code, NestJS modules, Prisma schema and
  migrations, unit/integration/e2e/security tests, contract DTO checks, the
  multi-stage Dockerfile and the build pipeline that produces a versioned
  container image with build metadata.
- `dataforgeai-deploy` owns: Helm charts and Kustomize overlays, environment
  values for local/dev/stage/prod, Prisma `migrate deploy` jobs, manual
  approvals for stage/prod, smoke tests against running clusters, deployment
  reports and rollback flows. The backend CI pipeline must not run Helm,
  Kustomize, `kubectl`, or any other deployment tooling.

### Pipeline shape

The backend `Jenkinsfile` runs on a Kubernetes agent pod with a Node container,
a Kaniko container for image builds, and a Trivy container for image scanning.
Stages mirror PRD section 14.1:

```text
checkout
install                       (npm ci)
contract DTO check            (npm run ci:contracts)
architecture check            (npm run architecture:check)
lint                          (npm run lint:check)
typecheck                     (npm run typecheck)
prisma validate               (npm run prisma:validate)
prisma generate               (npm run prisma:generate)
prisma migrate diff           (npm run prisma:migrate:diff)
unit tests                    (npm run test:unit)
integration tests             (npm run test:integration)
build artifact                (npm run build)
build image                   (Kaniko, no-push, --tarPath)
scan image                    (Trivy, fail on HIGH/CRITICAL)
push image                    (Kaniko, with registry auth)
publish build metadata        (image, tag, digest, git sha, contract version)
```

The full pipeline runs on every PR/branch. The `Build image`, `Scan image` and
`Push image` stages only run on `dev`, `main` and release tags.

Image tags follow INFRA section 4.5: `service:git-sha` and
`service:contract-version-git-sha`. The pipeline writes the produced digest to
`build-metadata.json` and archives it so the deploy pipeline can pin immutable
digests.

### What backend CI does NOT do

- It does not call Helm or Kustomize.
- It does not run `kubectl apply` or `kubectl rollout`.
- It does not own environment values, NetworkPolicies, or runtime secrets.
- It does not run `prisma migrate deploy` against any environment. Stage and
  prod migrations are a separate Jenkins job in `dataforgeai-deploy` with DB
  readiness checks and manual approval (INFRA section 5.3).

If a future task introduces deployment manifests in this repository, that
contradicts the polyrepo split documented in INFRA section 3 / 4 and must be
re-evaluated with the architecture team before merging.

## E2E Happy Path

The backend e2e suite (`test/happy-path.e2e-spec.ts`) exercises the full PRD
control-plane flow against a real PostgreSQL database. The Python ML service
and object storage are mocked at their DI boundaries
(`COMPUTE_HTTP_CLIENT`, `OBJECT_STORAGE_S3_CLIENT`); everything else — Prisma,
RBAC, signed status bridge, state machines, audit — runs in real mode.

Local run:

```bash
npm run test:e2e:up                                              # start throwaway PostgreSQL on 55432
DATABASE_URL_E2E="postgresql://postgres:postgres@127.0.0.1:55432/dataforge_e2e?schema=public" \
  npm run test:e2e
npm run test:e2e:down                                            # remove the container
```

`test/global-setup.ts` runs `prisma migrate deploy` against `DATABASE_URL_E2E`
(falling back to `DATABASE_URL`) before the suite starts, so the same flow
works in CI when PostgreSQL is provisioned via the agent pod template.
