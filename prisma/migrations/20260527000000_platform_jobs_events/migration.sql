-- CreateEnum
CREATE TYPE "PlatformJobType" AS ENUM (
  'ANALYZE_ONLY',
  'PREVIEW_ACTION_PLAN',
  'APPLY_SELECTED_ACTIONS',
  'EXPORT_DATASET',
  'IMPORT_REVIEW_RESULTS',
  'SYNC_CAPABILITIES'
);

-- CreateEnum
CREATE TYPE "PlatformJobStatus" AS ENUM (
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'CANCELLING'
);

-- CreateTable
CREATE TABLE "platform_jobs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "datasetId" TEXT,
    "datasetVersionId" TEXT,
    "actionPlanId" TEXT,
    "jobType" "PlatformJobType" NOT NULL,
    "status" "PlatformJobStatus" NOT NULL DEFAULT 'QUEUED',
    "stage" TEXT,
    "progress" INTEGER,
    "stepIndex" INTEGER,
    "stepCount" INTEGER,
    "requestedByUserId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "computeRunId" TEXT,
    "requestPayloadSummary" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "retryable" BOOLEAN,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ,
    "finishedAt" TIMESTAMPTZ,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "platform_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_events" (
    "id" TEXT NOT NULL,
    "platformJobId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "progress" INTEGER,
    "stepIndex" INTEGER,
    "stepCount" INTEGER,
    "message" TEXT,
    "artifactIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "payload" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_jobs_projectId_idempotencyKey_key" ON "platform_jobs"("projectId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "platform_jobs_projectId_status_createdAt_idx" ON "platform_jobs"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "platform_jobs_projectId_createdAt_idx" ON "platform_jobs"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_jobs_datasetVersionId_createdAt_idx" ON "platform_jobs"("datasetVersionId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_jobs_status_createdAt_idx" ON "platform_jobs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "platform_jobs_requestedByUserId_createdAt_idx" ON "platform_jobs"("requestedByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_jobs_computeRunId_idx" ON "platform_jobs"("computeRunId");

-- CreateIndex
CREATE INDEX "job_events_platformJobId_createdAt_idx" ON "job_events"("platformJobId", "createdAt");

-- CreateIndex
CREATE INDEX "job_events_platformJobId_status_createdAt_idx" ON "job_events"("platformJobId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "platform_jobs" ADD CONSTRAINT "platform_jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_jobs" ADD CONSTRAINT "platform_jobs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_jobs" ADD CONSTRAINT "platform_jobs_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "datasets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_jobs" ADD CONSTRAINT "platform_jobs_datasetVersionId_fkey" FOREIGN KEY ("datasetVersionId") REFERENCES "dataset_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_jobs" ADD CONSTRAINT "platform_jobs_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_events" ADD CONSTRAINT "job_events_platformJobId_fkey" FOREIGN KEY ("platformJobId") REFERENCES "platform_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey: link existing artifacts.platformJobId to platform_jobs (was nullable text without FK).
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_platformJobId_fkey" FOREIGN KEY ("platformJobId") REFERENCES "platform_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey: link existing dataset_versions.createdByJobId to platform_jobs.
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_createdByJobId_fkey" FOREIGN KEY ("createdByJobId") REFERENCES "platform_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
