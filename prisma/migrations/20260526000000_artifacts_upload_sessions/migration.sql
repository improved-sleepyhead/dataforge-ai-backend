-- CreateEnum
CREATE TYPE "ArtifactKind" AS ENUM (
  'RAW_ARCHIVE',
  'RAW_MANIFEST',
  'VALIDATED_MANIFEST',
  'TABULAR_PROFILE_REPORT',
  'TEXT_OCR_PROFILE_REPORT',
  'OBJECT_ANALYTICS_PASSPORTS',
  'EVIDENCE_BUNDLE',
  'DECISION_REPORT',
  'RECOMMENDED_ACTIONS',
  'REVIEW_QUEUE',
  'DATAFORGE_REPORT',
  'ACTION_PLAN',
  'PREPARED_DATASET',
  'SYNTHETIC_DATASET',
  'MODEL_IMPACT_REPORT',
  'EXPORT_PACKAGE',
  'DATASET_CARD',
  'LINEAGE',
  'PREDICTION_MANIFEST',
  'PREDICTION_VALIDATION_REPORT',
  'MODEL_ERROR_ANALYSIS_REPORT',
  'AMBIGUOUS_OBJECT_CANDIDATES',
  'PROBABLE_LABEL_ERROR_CANDIDATES',
  'OTHER'
);

-- CreateEnum
CREATE TYPE "ArtifactVisibility" AS ENUM (
  'PUBLIC_WITHIN_PROJECT',
  'RESTRICTED',
  'PRIVACY_RESTRICTED',
  'SYSTEM_INTERNAL'
);

-- CreateEnum
CREATE TYPE "UploadSessionStatus" AS ENUM (
  'CREATED',
  'UPLOADING',
  'COMPLETED',
  'FAILED_CHECKSUM',
  'FAILED',
  'EXPIRED'
);

-- CreateTable
CREATE TABLE "artifacts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "datasetId" TEXT,
    "datasetVersionId" TEXT,
    "platformJobId" TEXT,
    "kind" "ArtifactKind" NOT NULL,
    "uri" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "sha256" TEXT,
    "sizeBytes" BIGINT,
    "contentType" TEXT,
    "schemaVersion" TEXT,
    "visibility" "ArtifactVisibility" NOT NULL DEFAULT 'PUBLIC_WITHIN_PROJECT',
    "isImmutable" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_sessions" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "status" "UploadSessionStatus" NOT NULL DEFAULT 'CREATED',
    "targetBucket" TEXT NOT NULL,
    "targetObjectKey" TEXT NOT NULL,
    "expectedContentType" TEXT,
    "expectedSizeBytes" BIGINT,
    "clientSha256" TEXT,
    "completedArtifactId" TEXT,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "completedAt" TIMESTAMPTZ,
    "failureReason" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "upload_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "artifacts_bucket_objectKey_key" ON "artifacts"("bucket", "objectKey");

-- CreateIndex
CREATE INDEX "artifacts_organizationId_projectId_createdAt_idx" ON "artifacts"("organizationId", "projectId", "createdAt");

-- CreateIndex
CREATE INDEX "artifacts_datasetVersionId_kind_idx" ON "artifacts"("datasetVersionId", "kind");

-- CreateIndex
CREATE INDEX "artifacts_platformJobId_idx" ON "artifacts"("platformJobId");

-- CreateIndex
CREATE INDEX "artifacts_visibility_idx" ON "artifacts"("visibility");

-- CreateIndex
CREATE UNIQUE INDEX "upload_sessions_completedArtifactId_key" ON "upload_sessions"("completedArtifactId");

-- CreateIndex
CREATE UNIQUE INDEX "upload_sessions_targetBucket_targetObjectKey_key" ON "upload_sessions"("targetBucket", "targetObjectKey");

-- CreateIndex
CREATE INDEX "upload_sessions_datasetId_status_createdAt_idx" ON "upload_sessions"("datasetId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "upload_sessions_requestedByUserId_createdAt_idx" ON "upload_sessions"("requestedByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "upload_sessions_status_expiresAt_idx" ON "upload_sessions"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_datasetVersionId_fkey" FOREIGN KEY ("datasetVersionId") REFERENCES "dataset_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "datasets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_completedArtifactId_fkey" FOREIGN KEY ("completedArtifactId") REFERENCES "artifacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
