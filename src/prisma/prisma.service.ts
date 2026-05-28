import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common"
import { PrismaClient } from "@prisma/client"

export interface TimestampedRecord {
  createdAt?: Date | string
  updatedAt?: Date | string
}

export interface ProjectSummaryRecord {
  id: string
  name: string
}

export interface OrganizationRecord extends TimestampedRecord {
  id: string
  name: string
  slug: string
}

export interface OrganizationWriteData extends Record<string, unknown> {
  name: string
  slug: string
}

export interface ProjectRecord extends TimestampedRecord {
  createdByUserId: string
  description?: null | string
  id: string
  name: string
  organizationId: string
  policyVersion?: null | string
  riskProfile?: null | string
  slug: string
}

export interface DatasetRecord extends TimestampedRecord {
  createdByUserId: string
  description?: null | string
  domain?: null | string
  id: string
  modalities: string[]
  name: string
  primaryTaskType: string
  projectId: string
  riskProfile?: null | string
  slug: string
  status: string
  targetLabel?: null | string
}

export interface DatasetWriteData extends Record<string, unknown> {
  createdByUserId: string
  description?: null | string
  domain?: null | string
  modalities: string[]
  name: string
  primaryTaskType: string
  projectId: string
  riskProfile?: null | string
  slug: string
  targetLabel?: null | string
}

export interface DatasetVersionRecord extends TimestampedRecord {
  createdByJobId?: null | string
  createdByUserId: string
  datasetId: string
  decisionPolicyVersion?: null | string
  id: string
  inputManifestHash?: null | string
  outputManifestHash?: null | string
  parentVersionId?: null | string
  policyVersion?: null | string
  sourceActionPlanId?: null | string
  state: string
  summary?: null | Record<string, unknown>
  versionName: string
}

export interface DatasetVersionWriteData extends Record<string, unknown> {
  createdByJobId?: null | string
  createdByUserId: string
  datasetId: string
  decisionPolicyVersion?: null | string
  inputManifestHash?: null | string
  outputManifestHash?: null | string
  parentVersionId?: null | string
  policyVersion?: null | string
  sourceActionPlanId?: null | string
  state: string
  summary?: null | Record<string, unknown>
  versionName: string
}

export interface ProjectWriteData extends Record<string, unknown> {
  createdByUserId: string
  description?: null | string
  name: string
  organizationId: string
  policyVersion?: null | string
  riskProfile?: null | string
  slug: string
}

export interface MembershipWriteData extends Record<string, unknown> {
  organizationId: string
  projectId?: null | string
  role: string
  userId: string
}

export interface MembershipRecord
  extends MembershipWriteData,
    TimestampedRecord {
  id: string
}

export interface AuditEventWriteData extends Record<string, unknown> {
  actorUserId?: null | string
  entityId: string
  entityType: string
  eventType: string
  metadata?: null | Record<string, unknown>
  organizationId: string
  projectId?: null | string
  summary: string
}

export interface AuditEventRecord
  extends AuditEventWriteData,
    TimestampedRecord {
  id: string
}

export interface UserWriteData extends Record<string, unknown> {
  email: string
  name: string
  password: string
  role?: string
}

export interface UserRecord extends UserWriteData {
  id: string
  projectsCreated?: ProjectSummaryRecord[]
  role: string
}

export interface PlatformJobWriteData extends Record<string, unknown> {
  actionPlanId?: null | string
  computeRunId?: null | string
  datasetId?: null | string
  datasetVersionId?: null | string
  errorCode?: null | string
  errorMessage?: null | string
  idempotencyKey?: null | string
  jobType: string
  organizationId: string
  progress?: null | number
  projectId: string
  requestPayloadSummary?: null | Record<string, unknown>
  requestedByUserId: string
  retryable?: boolean | null
  stage?: null | string
  status?: string
  stepCount?: null | number
  stepIndex?: null | number
}

export interface PlatformJobRecord
  extends PlatformJobWriteData,
    TimestampedRecord {
  finishedAt?: Date | null | string
  id: string
  startedAt?: Date | null | string
  status: string
}

export interface JobEventWriteData extends Record<string, unknown> {
  artifactIds?: string[]
  message?: null | string
  payload?: null | Record<string, unknown>
  platformJobId: string
  progress?: null | number
  stage: string
  status: string
  stepCount?: null | number
  stepIndex?: null | number
}

export interface JobEventRecord extends JobEventWriteData, TimestampedRecord {
  id: string
}

export interface ActionPlanRecordWriteData extends Record<string, unknown> {
  actionPlanArtifactId: string
  approvalRequestId?: null | string
  configHash: string
  createdByUserId: string
  datasetId: string
  decisionReportArtifactId?: null | string
  methodOverrides?: null | unknown[]
  policyVersion: string
  projectId: string
  requiredApproverRole?: null | string
  requiresApproval: boolean
  riskSummary?: null | Record<string, unknown>
  selectedRecommendationIds: string[]
  sourceDatasetVersionId: string
  status?: string
  targetDatasetVersionId?: null | string
  targetVersionName?: null | string
  validationGates?: null | Record<string, unknown>
}

export interface ActionPlanRecordRecord
  extends ActionPlanRecordWriteData,
    TimestampedRecord {
  id: string
  status: string
}

export interface ApprovalRequestWriteData extends Record<string, unknown> {
  actionPlanId?: null | string
  configHash: string
  datasetVersionId?: null | string
  decidedAt?: Date | null | string
  decidedByUserId?: null | string
  decidedDecisionId?: null | string
  expiresAt?: Date | null | string
  policyVersion: string
  projectId: string
  reason: string
  requestedByUserId: string
  requiredRole: string
  riskSummary?: null | Record<string, unknown>
  status?: string
}

export interface ApprovalRequestRecord
  extends ApprovalRequestWriteData,
    TimestampedRecord {
  id: string
  status: string
}

export interface ApprovalDecisionWriteData extends Record<string, unknown> {
  approvalRequestId: string
  configHash: string
  decidedByUserId: string
  decision: string
  metadata?: null | Record<string, unknown>
  policyVersion: string
  reason?: null | string
}

export interface ApprovalDecisionRecord
  extends ApprovalDecisionWriteData,
    TimestampedRecord {
  id: string
}

export interface ExportPackageRecordWriteData extends Record<string, unknown> {
  artifactIds?: string[]
  blockedReason?: null | string
  createdByJobId?: null | string
  createdByUserId: string
  datasetId: string
  datasetVersionId: string
  exportFormat: string
  failureReason?: null | string
  metadata?: null | Record<string, unknown>
  organizationId: string
  policyVersion: string
  projectId: string
  riskProfile?: null | string
  status?: string
}

export interface ExportPackageRecordRecord
  extends ExportPackageRecordWriteData,
    TimestampedRecord {
  id: string
  status: string
}

export interface CapabilitySnapshotWriteData extends Record<string, unknown> {
  capabilitiesJson: Record<string, unknown>
  createdByUserId?: null | string
  organizationId?: null | string
  projectId?: null | string
  serviceVersion?: null | string
  source: string
}

export interface CapabilitySnapshotRecord extends CapabilitySnapshotWriteData {
  createdAt?: Date | string
  id: string
}

interface PrismaLifecycle {
  $connect(): Promise<void>
  $disconnect(): Promise<void>
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  onModuleInit(): void {
    // Prisma connects lazily on first query. Keeping startup DB-independent
    // preserves /health/live semantics when PostgreSQL is temporarily down.
  }

  async onModuleDestroy(): Promise<void> {
    await (this as unknown as PrismaLifecycle).$disconnect()
  }
}
