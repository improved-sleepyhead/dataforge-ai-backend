-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED'
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "actionPlanId" TEXT,
    "datasetVersionId" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "riskSummary" JSONB,
    "requiredRole" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "configHash" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ,
    "decidedAt" TIMESTAMPTZ,
    "decidedByUserId" TEXT,
    "decidedDecisionId" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_decisions" (
    "id" TEXT NOT NULL,
    "approvalRequestId" TEXT NOT NULL,
    "decision" "ApprovalStatus" NOT NULL,
    "decidedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "policyVersion" TEXT NOT NULL,
    "configHash" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_decidedDecisionId_key" ON "approval_requests"("decidedDecisionId");

-- CreateIndex
CREATE INDEX "approval_requests_projectId_status_createdAt_idx" ON "approval_requests"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "approval_requests_actionPlanId_idx" ON "approval_requests"("actionPlanId");

-- CreateIndex
CREATE INDEX "approval_requests_datasetVersionId_idx" ON "approval_requests"("datasetVersionId");

-- CreateIndex
CREATE INDEX "approval_requests_configHash_idx" ON "approval_requests"("configHash");

-- CreateIndex
CREATE INDEX "approval_requests_requestedByUserId_createdAt_idx" ON "approval_requests"("requestedByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "approval_decisions_approvalRequestId_createdAt_idx" ON "approval_decisions"("approvalRequestId", "createdAt");

-- CreateIndex
CREATE INDEX "approval_decisions_decidedByUserId_createdAt_idx" ON "approval_decisions"("decidedByUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decidedDecisionId_fkey" FOREIGN KEY ("decidedDecisionId") REFERENCES "approval_decisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_approvalRequestId_fkey" FOREIGN KEY ("approvalRequestId") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_plan_records" ADD CONSTRAINT "action_plan_records_approvalRequestId_fkey" FOREIGN KEY ("approvalRequestId") REFERENCES "approval_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
