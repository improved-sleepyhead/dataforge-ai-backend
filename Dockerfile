# syntax=docker/dockerfile:1.6
#
# DataForge AI NestJS backend image.
#
# Two-stage build: a `builder` stage installs the full toolchain, runs Prisma
# generate and `nest build`; the runtime stage copies only `dist/`, the
# generated Prisma client and a pruned production node_modules so the final
# image stays small. Production stage runs as a non-root user (PRD section 22 /
# steering "backend-container-k8s-readiness").
#
# Migrations are NOT run at container start. The Kubernetes deploy pipeline
# (`dataforgeai-deploy`) is responsible for invoking `prisma migrate deploy`
# as a separate Job before rolling out a new backend image.
#
# Build: `docker build -t dataforgeai/backend:<sha> .`
# Run:   `docker run --rm -p 4200:4200 -e DATABASE_URL=... dataforgeai/backend:<sha>`

# --- Stage 1: builder ---------------------------------------------------------
FROM node:22-alpine AS builder

# Build-time only: keep apk install in the builder stage so the runtime stage
# stays minimal. `dumb-init` is added later in the runtime stage, not here.
WORKDIR /app

# Install dependencies first so Docker can cache the layer when only sources
# change. We need devDependencies for `nest build` and prisma generate.
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --no-audit --no-fund

# Copy sources and compile.
COPY tsconfig*.json ./
COPY nest-cli.json ./
COPY scripts ./scripts/
COPY src ./src/

RUN npx prisma generate
RUN npm run build

# Prune devDependencies for the runtime stage.
RUN npm prune --omit=dev

# --- Stage 2: runtime ---------------------------------------------------------
FROM node:22-alpine AS runtime

ARG APP_VERSION=0.0.0-dev
ARG CONTRACT_VERSION=v1
ARG GIT_SHA=

# `dumb-init` ensures correct PID 1 signal forwarding so SIGTERM reaches Node
# and Nest enableShutdownHooks() can disconnect Prisma cleanly.
RUN apk add --no-cache dumb-init

ENV NODE_ENV=production \
    PORT=4200 \
    APP_VERSION=${APP_VERSION} \
    CONTRACT_VERSION=${CONTRACT_VERSION} \
    GIT_SHA=${GIT_SHA}

LABEL org.opencontainers.image.title="dataforgeai-backend" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      ai.dataforge.contract-version="${CONTRACT_VERSION}"

WORKDIR /app

# Copy compiled output, generated Prisma client and pruned node_modules.
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

# Drop privileges. node:22-alpine ships with a non-root `node` user.
RUN chown -R node:node /app
USER node

EXPOSE 4200

# Built-in HEALTHCHECK so docker run / docker compose can detect readiness.
# Kubernetes uses its own probes and ignores HEALTHCHECK — that is intentional.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||'4200')+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
