-- CreateEnum
CREATE TYPE "DatasetStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DatasetVersionState" AS ENUM ('RAW', 'PROFILED', 'CANDIDATE', 'VALIDATING', 'VALIDATION_FAILED', 'REVIEW_REQUIRED', 'APPROVED', 'TRAINING_READY', 'EXPORTED', 'REJECTED', 'SUPERSEDED', 'FAILED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "datasets" ADD COLUMN "description" TEXT,
ADD COLUMN "domain" TEXT,
ADD COLUMN "status" "DatasetStatus" NOT NULL DEFAULT 'ACTIVE';

UPDATE "datasets" SET "primaryTaskType" = 'analysis' WHERE "primaryTaskType" IS NULL;

ALTER TABLE "datasets" ALTER COLUMN "primaryTaskType" SET NOT NULL;

-- CreateTable
CREATE TABLE "dataset_versions" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "parentVersionId" TEXT,
    "versionName" TEXT NOT NULL,
    "state" "DatasetVersionState" NOT NULL,
    "createdByJobId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "sourceActionPlanId" TEXT,
    "policyVersion" TEXT,
    "decisionPolicyVersion" TEXT,
    "inputManifestHash" TEXT,
    "outputManifestHash" TEXT,
    "summary" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "dataset_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "datasets_projectId_status_createdAt_idx" ON "datasets"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "dataset_versions_datasetId_state_createdAt_idx" ON "dataset_versions"("datasetId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "dataset_versions_createdByUserId_idx" ON "dataset_versions"("createdByUserId");

-- CreateIndex
CREATE INDEX "dataset_versions_parentVersionId_idx" ON "dataset_versions"("parentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "dataset_versions_datasetId_versionName_key" ON "dataset_versions"("datasetId", "versionName");

-- AddForeignKey
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "datasets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_parentVersionId_fkey" FOREIGN KEY ("parentVersionId") REFERENCES "dataset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
