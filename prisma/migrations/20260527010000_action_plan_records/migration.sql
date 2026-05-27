-- CreateEnum
CREATE TYPE "ActionPlanStatus" AS ENUM (
  'DRAFT',
  'REQUIRES_APPROVAL',
  'APPROVED',
  'RUNNING',
  'MATERIALIZED',
  'REJECTED',
  'FAILED',
  'CANCELLED',
  'SUPERSEDED'
);

-- CreateTable
CREATE TABLE "action_plan_records" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "sourceDatasetVersionId" TEXT NOT NULL,
    "targetDatasetVersionId" TEXT,
    "decisionReportArtifactId" TEXT,
    "actionPlanArtifactId" TEXT NOT NULL,
    "selectedRecommendationIds" JSONB NOT NULL,
    "methodOverrides" JSONB,
    "status" "ActionPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "requiredApproverRole" TEXT,
    "approvalRequestId" TEXT,
    "policyVersion" TEXT NOT NULL,
    "configHash" TEXT NOT NULL,
    "riskSummary" JSONB,
    "validationGates" JSONB,
    "targetVersionName" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "action_plan_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "action_plan_records_projectId_status_createdAt_idx" ON "action_plan_records"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "action_plan_records_sourceDatasetVersionId_createdAt_idx" ON "action_plan_records"("sourceDatasetVersionId", "createdAt");

-- CreateIndex
CREATE INDEX "action_plan_records_datasetId_createdAt_idx" ON "action_plan_records"("datasetId", "createdAt");

-- CreateIndex
CREATE INDEX "action_plan_records_approvalRequestId_idx" ON "action_plan_records"("approvalRequestId");

-- CreateIndex
CREATE INDEX "action_plan_records_configHash_idx" ON "action_plan_records"("configHash");

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "datasets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_sourceDatasetVersionId_fkey" FOREIGN KEY ("sourceDatasetVersionId") REFERENCES "dataset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_targetDatasetVersionId_fkey" FOREIGN KEY ("targetDatasetVersionId") REFERENCES "dataset_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_actionPlanArtifactId_fkey" FOREIGN KEY ("actionPlanArtifactId") REFERENCES "artifacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_decisionReportArtifactId_fkey" FOREIGN KEY ("decisionReportArtifactId") REFERENCES "artifacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
