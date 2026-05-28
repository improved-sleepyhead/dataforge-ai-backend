import { Injectable, NotFoundException } from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventRecord,
  AuditEventWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import type { AuditEventTypeName } from "./audit-event-types"
import { redactAuditMetadata } from "./audit-redaction"
import type { AuditEventListQueryDto } from "./dto/audit-event-list-query.dto"
import type { AuditEventDto } from "./dto/audit-event.dto"

interface AuditPrismaClient {
  auditEvent: {
    create(args: { data: AuditEventWriteData }): Promise<AuditEventRecord>
    findMany(args: {
      cursor?: { id: string }
      orderBy?: Record<string, string>[] | Record<string, string>
      skip?: number
      take?: number
      where: Record<string, unknown>
    }): Promise<AuditEventRecord[]>
  }
  membership: {
    findMany(args: {
      where: {
        organizationId?: string
        projectId?: null | string
        userId: string
      }
    }): Promise<MembershipRecord[]>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

export interface AuditWriteInput {
  /** UserId of the actor or null for system actor (bridge, scheduler). */
  actorUserId: null | string
  entityId: string
  entityType: string
  eventType: AuditEventTypeName | (string & Record<never, never>)
  metadata?: null | Record<string, unknown>
  organizationId: string
  projectId?: null | string
  summary: string
}

/**
 * AuditService is the canonical writer of AuditEvent rows (PRD §4.3 / §17 /
 * steering 05).
 *
 * Every state-changing service in the platform calls AuditService.append with
 * a stable AuditEventTypeName from audit-event-types.ts. The service:
 *
 *   - normalises actor (user or system) into actorUserId or null;
 *   - redacts metadata through redactAuditMetadata so signed URL query
 *     strings, raw PII keys and oversized text never make it into the row;
 *   - persists the AuditEvent in append-only mode.
 *
 * AuditService is also the read path: GET /projects/:projectId/audit-events
 * walks the same redacted rows and is scoped through
 * ProjectWorkspacePermissionService (audit:read_project permission).
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  /**
   * Append an audit event from a user-facing service. Caller is responsible
   * for supplying organizationId/projectId/entity identifiers; AuditService
   * redacts metadata and writes the row.
   */
  async appendUserAction(
    actor: CurrentUserPayload,
    input: Omit<AuditWriteInput, "actorUserId">
  ): Promise<AuditEventRecord> {
    return this.append({ ...input, actorUserId: actor.id })
  }

  /**
   * Append an audit event from a system actor (status bridge, scheduled job).
   * actorUserId is forced to null so the read DTO surfaces "system" cleanly.
   */
  async appendSystemAction(
    input: Omit<AuditWriteInput, "actorUserId">
  ): Promise<AuditEventRecord> {
    return this.append({ ...input, actorUserId: null })
  }

  async append(input: AuditWriteInput): Promise<AuditEventRecord> {
    const data: AuditEventWriteData = {
      actorUserId: input.actorUserId ?? null,
      entityId: input.entityId,
      entityType: input.entityType,
      eventType: input.eventType,
      metadata: redactAuditMetadata(input.metadata ?? null),
      organizationId: input.organizationId,
      projectId: input.projectId ?? null,
      summary: clampSummary(input.summary)
    }
    return this.db.auditEvent.create({ data })
  }

  async listForProject(
    projectId: string,
    query: AuditEventListQueryDto,
    currentUser: CurrentUserPayload
  ): Promise<AuditEventDto[]> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.AUDIT_READ_PROJECT
      )
    ) {
      throw new NotFoundException("Project not found")
    }

    const limit = query.limit ?? 50
    const where: Record<string, unknown> = { projectId: project.id }
    if (query.eventType) where.eventType = query.eventType
    if (query.entityType) where.entityType = query.entityType
    if (query.entityId) where.entityId = query.entityId

    const rows = await this.db.auditEvent.findMany({
      cursor: query.cursor ? { id: query.cursor } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: query.cursor ? 1 : 0,
      take: limit,
      where
    })
    return rows.map(row => mapToDto(row))
  }

  private async resolveProjectAccess(
    project: ProjectRecord,
    currentUser: CurrentUserPayload
  ) {
    const projectMemberships = await this.db.membership.findMany({
      where: { projectId: project.id, userId: currentUser.id }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    return this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      project.id
    )
  }

  private get db(): AuditPrismaClient {
    return this.prisma as unknown as AuditPrismaClient
  }
}

function clampSummary(summary: string): string {
  const trimmed = summary.trim()
  return trimmed.length > 512 ? `${trimmed.slice(0, 509)}...` : trimmed
}

function mapToDto(row: AuditEventRecord): AuditEventDto {
  return {
    actorUserId: row.actorUserId ?? null,
    createdAt: toIsoString(row.createdAt),
    entityId: row.entityId,
    entityType: row.entityType,
    eventType: row.eventType,
    id: row.id,
    metadata: row.metadata ?? null,
    organizationId: row.organizationId,
    projectId: row.projectId ?? null,
    summary: row.summary
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}
