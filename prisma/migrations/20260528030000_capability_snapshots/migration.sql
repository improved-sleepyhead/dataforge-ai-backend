-- CreateTable
CREATE TABLE "capability_snapshots" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "projectId" TEXT,
    "source" TEXT NOT NULL,
    "serviceVersion" TEXT,
    "capabilitiesJson" JSONB NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capability_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "capability_snapshots_projectId_createdAt_idx" ON "capability_snapshots"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "capability_snapshots_organizationId_createdAt_idx" ON "capability_snapshots"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "capability_snapshots_source_createdAt_idx" ON "capability_snapshots"("source", "createdAt");

-- AddForeignKey
ALTER TABLE "capability_snapshots" ADD CONSTRAINT "capability_snapshots_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capability_snapshots" ADD CONSTRAINT "capability_snapshots_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
