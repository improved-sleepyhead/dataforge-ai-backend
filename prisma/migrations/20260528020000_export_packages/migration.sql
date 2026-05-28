-- CreateEnum
CREATE TYPE "ExportPackageStatus" AS ENUM (
  'CREATED',
  'PENDING',
  'READY',
  'FAILED',
  'BLOCKED'
);

-- CreateTable
CREATE TABLE "export_package_records" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "datasetVersionId" TEXT NOT NULL,
    "createdByJobId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "status" "ExportPackageStatus" NOT NULL DEFAULT 'CREATED',
    "exportFormat" TEXT NOT NULL,
    "artifactIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "policyVersion" TEXT NOT NULL,
    "riskProfile" TEXT,
    "blockedReason" TEXT,
    "failureReason" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "export_package_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "export_package_records_projectId_status_createdAt_idx" ON "export_package_records"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "export_package_records_datasetVersionId_createdAt_idx" ON "export_package_records"("datasetVersionId", "createdAt");

-- CreateIndex
CREATE INDEX "export_package_records_createdByUserId_createdAt_idx" ON "export_package_records"("createdByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "export_package_records_createdByJobId_idx" ON "export_package_records"("createdByJobId");

-- AddForeignKey
ALTER TABLE "export_package_records" ADD CONSTRAINT "export_package_records_datasetVersionId_fkey" FOREIGN KEY ("datasetVersionId") REFERENCES "dataset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_package_records" ADD CONSTRAINT "export_package_records_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_package_records" ADD CONSTRAINT "export_package_records_createdByJobId_fkey" FOREIGN KEY ("createdByJobId") REFERENCES "platform_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_package_records" ADD CONSTRAINT "export_package_records_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
