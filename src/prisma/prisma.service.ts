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

interface PrismaLifecycle {
  $connect(): Promise<void>
  $disconnect(): Promise<void>
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  async onModuleInit(): Promise<void> {
    await (this as unknown as PrismaLifecycle).$connect()
  }

  async onModuleDestroy(): Promise<void> {
    await (this as unknown as PrismaLifecycle).$disconnect()
  }
}
