import {
  BadRequestException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  ActionPlanRecordRecord,
  ApprovalDecisionRecord,
  ApprovalDecisionWriteData,
  ApprovalRequestRecord,
  ApprovalRequestWriteData,
  AuditEventWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ActionPlanStatus } from "../action-plans/action-plan-state-machine"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { ApprovalPolicyService } from "./approval-policy.service"
import {
  ApprovalStateTransitionError,
  ApprovalStatus,
  USER_DECISION_STATUSES,
  assertApprovalTransition
} from "./approval-state-machine"
import type { ApprovalDecisionDto } from "./dto/approval-decision.dto"
import type { ApprovalListQueryDto } from "./dto/approval-list-query.dto"
import type { ApprovalRequestDto } from "./dto/approval-request.dto"
import type { DecideApprovalRequestDto } from "./dto/decide-approval.dto"
import type { RequestActionPlanApprovalDto } from "./dto/request-approval.dto"

const APPROVAL_REQUESTED_EVENT = "APPROVAL_REQUESTED"
const APPROVAL_DECISION_RECORDED_EVENT = "APPROVAL_DECISION_RECORDED"
const APPROVAL_REQUEST_ENTITY_TYPE = "ApprovalRequest"
const APPROVAL_DECISION_ENTITY_TYPE = "ApprovalDecision"

const REQUEST_REASON_MAX = 2048
const DECISION_REASON_MAX = 2048
const RISK_SUMMARY_FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "rawText",
  "rawCsv",
  "rawJsonl",
  "rawPayload",
  "ocrText",
  "ssn",
  "creditCard",
  "personalEmail",
  "phoneNumber",
  "authorization",
  "serviceSignature"
])

interface ApprovalsPrismaClient {
  $transaction<T>(fn: (tx: ApprovalsPrismaClient) => Promise<T>): Promise<T>
  actionPlanRecord: {
    findUnique(args: {
      where: { id: string }
    }): Promise<ActionPlanRecordRecord | null>
    update(args: {
      data: Partial<ActionPlanRecordRecord>
      where: { id: string }
    }): Promise<ActionPlanRecordRecord>
  }
  approvalDecision: {
    create(args: {
      data: ApprovalDecisionWriteData
    }): Promise<ApprovalDecisionRecord>
    count(args: { where: { approvalRequestId: string } }): Promise<number>
  }
  approvalRequest: {
    create(args: {
      data: ApprovalRequestWriteData
    }): Promise<ApprovalRequestRecord>
    findUnique(args: {
      where: { id: string }
    }): Promise<ApprovalRequestRecord | null>
    findMany(args: {
      cursor?: { id: string }
      orderBy?: Record<string, string>
      skip?: number
      take?: number
      where: Record<string, unknown>
    }): Promise<ApprovalRequestRecord[]>
    update(args: {
      data: Partial<ApprovalRequestRecord>
      where: { id: string }
    }): Promise<ApprovalRequestRecord>
  }
  auditEvent: {
    create(args: { data: AuditEventWriteData }): Promise<unknown>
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

/**
 * ApprovalsService implements PRD §3.6 / §5.9 / §8.4.
 *
 * - `requestForActionPlan` creates a PENDING ApprovalRequest for an ActionPlan
 *   that requires approval. The ActionPlan is moved DRAFT -> REQUIRES_APPROVAL
 *   if it was still DRAFT, or kept on REQUIRES_APPROVAL with the request id
 *   linked. ActionPlan/configHash/policyVersion are echoed onto the request so
 *   any later mutation (which produces a new ActionPlanRecord with a different
 *   configHash) automatically invalidates the previous approval through the
 *   ActionPlan supersede flow that is already implemented in
 *   ActionPlansService.preview.
 * - `decide` appends a single final ApprovalDecision (APPROVED or REJECTED),
 *   updates the ApprovalRequest atomically and propagates the decision to the
 *   linked ActionPlanRecord (REQUIRES_APPROVAL -> APPROVED on APPROVED,
 *   REQUIRES_APPROVAL -> REJECTED on REJECTED). Re-deciding throws
 *   APPROVAL_REQUEST_TERMINAL.
 * - `list` and `getById` are scoped: callers without project workspace access
 *   never see other projects' requests; we return 404 instead of 403 to avoid
 *   leaking the existence of restricted requests.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly policy: ApprovalPolicyService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async requestForActionPlan(
    actionPlanId: string,
    dto: RequestActionPlanApprovalDto,
    currentUser: CurrentUserPayload
  ): Promise<ApprovalRequestDto> {
    const actionPlan = await this.db.actionPlanRecord.findUnique({
      where: { id: actionPlanId }
    })
    if (!actionPlan) throw new NotFoundException("ActionPlan not found")

    const project = await this.db.project.findUnique({
      where: { id: actionPlan.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("ActionPlan not found")
    }

    if (!dto.reason || dto.reason.trim().length === 0) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Approval reason is required."
      })
    }
    this.policy.assertCanRequestApproval({ requesterAccess: access })

    if (!actionPlan.requiresApproval) {
      throw new BadRequestException({
        code: "ACTION_PLAN_REQUIRES_APPROVAL",
        message: "ActionPlan does not require approval."
      })
    }

    const status = actionPlan.status as ActionPlanStatus
    if (
      status !== ActionPlanStatus.DRAFT &&
      status !== ActionPlanStatus.REQUIRES_APPROVAL
    ) {
      throw new BadRequestException({
        code: "ACTION_PLAN_STATE_CONFLICT",
        message: `ActionPlan in ${status} cannot request approval.`
      })
    }

    return this.db.$transaction(async tx => {
      // If a non-terminal approval request already exists for this plan,
      // surface it. PRD §3.6 keeps the workflow idempotent: re-issuing the
      // request just returns the existing PENDING one.
      if (actionPlan.approvalRequestId) {
        const existing = await tx.approvalRequest.findUnique({
          where: { id: actionPlan.approvalRequestId }
        })
        if (
          existing &&
          (existing.status as ApprovalStatus) === ApprovalStatus.PENDING
        ) {
          return mapRequestToDto(existing)
        }
      }

      const requiredRole = actionPlan.requiredApproverRole?.trim()
      if (!requiredRole) {
        throw new BadRequestException({
          code: "APPROVAL_REQUIRED_ROLE_MISSING",
          message:
            "ActionPlan does not specify a required approver role; cannot request approval."
        })
      }

      const created = await tx.approvalRequest.create({
        data: {
          actionPlanId: actionPlan.id,
          configHash: actionPlan.configHash,
          datasetVersionId: actionPlan.sourceDatasetVersionId ?? null,
          policyVersion: actionPlan.policyVersion,
          projectId: actionPlan.projectId,
          reason: clampString(dto.reason, REQUEST_REASON_MAX),
          requestedByUserId: currentUser.id,
          requiredRole,
          riskSummary: redactRiskSummary(dto.riskSummary)
        }
      })

      // Move ActionPlan into REQUIRES_APPROVAL if it was still DRAFT and
      // record the linkage. Use the action-plan state machine for safety.
      const nextActionPlanStatus =
        status === ActionPlanStatus.DRAFT
          ? ActionPlanStatus.REQUIRES_APPROVAL
          : ActionPlanStatus.REQUIRES_APPROVAL
      await tx.actionPlanRecord.update({
        data: {
          approvalRequestId: created.id,
          status: nextActionPlanStatus
        },
        where: { id: actionPlan.id }
      })

      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: created.id,
          entityType: APPROVAL_REQUEST_ENTITY_TYPE,
          eventType: APPROVAL_REQUESTED_EVENT,
          metadata: {
            actionPlanId: actionPlan.id,
            configHash: actionPlan.configHash,
            policyVersion: actionPlan.policyVersion,
            requiredRole
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `Approval requested for ActionPlan ${actionPlan.id}`
        }
      })

      return mapRequestToDto(created)
    })
  }

  async decide(
    approvalRequestId: string,
    dto: DecideApprovalRequestDto,
    currentUser: CurrentUserPayload
  ): Promise<{ decision: ApprovalDecisionDto; request: ApprovalRequestDto }> {
    if (!USER_DECISION_STATUSES.has(dto.decision as ApprovalStatus)) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Decision must be APPROVED or REJECTED."
      })
    }
    if (
      dto.decision === ApprovalStatus.REJECTED &&
      (!dto.reason || dto.reason.trim().length === 0)
    ) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Rejection reason is required."
      })
    }

    const request = await this.db.approvalRequest.findUnique({
      where: { id: approvalRequestId }
    })
    if (!request) throw new NotFoundException("ApprovalRequest not found")

    const project = await this.db.project.findUnique({
      where: { id: request.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("ApprovalRequest not found")
    }
    const currentStatus = request.status as ApprovalStatus
    const nextStatus = dto.decision as ApprovalStatus
    try {
      assertApprovalTransition(currentStatus, nextStatus)
    } catch (error) {
      if (error instanceof ApprovalStateTransitionError) {
        throw new BadRequestException({
          code: error.code,
          message: error.message
        })
      }
      throw error
    }

    const linkedActionPlan = request.actionPlanId
      ? await this.db.actionPlanRecord.findUnique({
          where: { id: request.actionPlanId }
        })
      : null
    if (request.actionPlanId && !linkedActionPlan) {
      throw new BadRequestException({
        code: "APPROVAL_REQUEST_STATE_CONFLICT",
        message: "Linked ActionPlan is no longer available."
      })
    }
    assertRequestMatchesActionPlan(request, linkedActionPlan)

    this.policy.assertCanDecide({
      actionPlanCreatedByUserId: linkedActionPlan?.createdByUserId ?? null,
      approverRole: request.requiredRole,
      decisionUserAccess: access,
      decisionUserId: currentUser.id,
      requestedByUserId: request.requestedByUserId
    })

    return this.db.$transaction(async tx => {
      // Re-load inside transaction so concurrent deciders cannot race past
      // the terminal check. Append a single decision row.
      const fresh = await tx.approvalRequest.findUnique({
        where: { id: approvalRequestId }
      })
      if (!fresh) throw new NotFoundException("ApprovalRequest not found")
      const freshStatus = fresh.status as ApprovalStatus
      if (freshStatus !== ApprovalStatus.PENDING) {
        throw new BadRequestException({
          code: "APPROVAL_REQUEST_TERMINAL",
          message: `ApprovalRequest is in terminal status ${freshStatus}.`
        })
      }
      const freshActionPlan = fresh.actionPlanId
        ? await tx.actionPlanRecord.findUnique({
            where: { id: fresh.actionPlanId }
          })
        : null
      if (fresh.actionPlanId && !freshActionPlan) {
        throw new BadRequestException({
          code: "APPROVAL_REQUEST_STATE_CONFLICT",
          message: "Linked ActionPlan is no longer available."
        })
      }
      assertRequestMatchesActionPlan(fresh, freshActionPlan)

      const decisionsCount = await tx.approvalDecision.count({
        where: { approvalRequestId }
      })
      if (decisionsCount > 0) {
        // Defence-in-depth: schema does not enforce one-decision-per-request
        // at the DB layer, so we double-check here. Append-only constraint
        // (PRD §4) means duplicates would create state ambiguity.
        throw new BadRequestException({
          code: "APPROVAL_REQUEST_TERMINAL",
          message: "ApprovalRequest already has a final decision."
        })
      }

      const decision = await tx.approvalDecision.create({
        data: {
          approvalRequestId: fresh.id,
          configHash: fresh.configHash,
          decidedByUserId: currentUser.id,
          decision: nextStatus,
          metadata: null,
          policyVersion: fresh.policyVersion,
          reason:
            nextStatus === ApprovalStatus.REJECTED
              ? clampString(dto.reason ?? "", DECISION_REASON_MAX)
              : dto.reason
                ? clampString(dto.reason, DECISION_REASON_MAX)
                : null
        }
      })

      const updatedRequest = await tx.approvalRequest.update({
        data: {
          decidedAt: new Date(),
          decidedByUserId: currentUser.id,
          decidedDecisionId: decision.id,
          status: nextStatus
        },
        where: { id: fresh.id }
      })

      // Reflect decision back onto the linked ActionPlanRecord (when present
      // and still REQUIRES_APPROVAL).
      if (fresh.actionPlanId) {
        const actionPlan = await tx.actionPlanRecord.findUnique({
          where: { id: fresh.actionPlanId }
        })
        if (
          actionPlan &&
          (actionPlan.status as ActionPlanStatus) ===
            ActionPlanStatus.REQUIRES_APPROVAL &&
          actionPlan.configHash === fresh.configHash
        ) {
          await tx.actionPlanRecord.update({
            data: {
              status:
                nextStatus === ApprovalStatus.APPROVED
                  ? ActionPlanStatus.APPROVED
                  : ActionPlanStatus.REJECTED
            },
            where: { id: actionPlan.id }
          })
        }
      }

      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: decision.id,
          entityType: APPROVAL_DECISION_ENTITY_TYPE,
          eventType: APPROVAL_DECISION_RECORDED_EVENT,
          metadata: {
            actionPlanId: fresh.actionPlanId ?? null,
            approvalRequestId: fresh.id,
            configHash: fresh.configHash,
            decision: nextStatus,
            policyVersion: fresh.policyVersion,
            requiredRole: fresh.requiredRole
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `Approval ${nextStatus.toLowerCase()} for request ${fresh.id}`
        }
      })

      return {
        decision: mapDecisionToDto(decision),
        request: mapRequestToDto(updatedRequest)
      }
    })
  }

  async getById(
    approvalRequestId: string,
    currentUser: CurrentUserPayload
  ): Promise<ApprovalRequestDto> {
    const request = await this.db.approvalRequest.findUnique({
      where: { id: approvalRequestId }
    })
    if (!request) throw new NotFoundException("ApprovalRequest not found")
    const project = await this.db.project.findUnique({
      where: { id: request.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const access = await this.resolveProjectAccess(project, currentUser)
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new NotFoundException("ApprovalRequest not found")
    }
    return mapRequestToDto(request)
  }

  async list(
    query: ApprovalListQueryDto,
    currentUser: CurrentUserPayload
  ): Promise<ApprovalRequestDto[]> {
    const limit = query.limit ?? 50
    const memberships = await this.db.membership.findMany({
      where: { userId: currentUser.id }
    })
    const directProjectIds = memberships
      .map(m => m.projectId)
      .filter((id): id is string => Boolean(id))
    const orgIds = memberships
      .filter(m => m.projectId === null)
      .map(m => m.organizationId)

    if (directProjectIds.length === 0 && orgIds.length === 0) return []

    // Resolve org-scoped projects via project list lookup. We avoid leaking
    // projects from organizations the user is not a member of.
    const orgProjects = orgIds.length
      ? await (
          this.db as unknown as {
            project: {
              findMany(args: {
                where: { organizationId: { in: string[] } }
              }): Promise<ProjectRecord[]>
            }
          }
        ).project.findMany({ where: { organizationId: { in: orgIds } } })
      : []
    const accessibleProjectIds = new Set<string>([
      ...directProjectIds,
      ...orgProjects.map(p => p.id)
    ])
    if (query.projectId) {
      if (!accessibleProjectIds.has(query.projectId)) return []
    }

    const where: Record<string, unknown> = {
      projectId: query.projectId
        ? query.projectId
        : { in: [...accessibleProjectIds] }
    }
    if (query.status) where.status = query.status
    if (query.actionPlanId) where.actionPlanId = query.actionPlanId

    const requests = await this.db.approvalRequest.findMany({
      cursor: query.cursor ? { id: query.cursor } : undefined,
      orderBy: { createdAt: "desc" },
      skip: query.cursor ? 1 : 0,
      take: limit,
      where
    })
    return requests.map(mapRequestToDto)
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

  private get db(): ApprovalsPrismaClient {
    return this.prisma as unknown as ApprovalsPrismaClient
  }
}

function clampString(value: string, max: number): string {
  const trimmed = value.trim()
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function redactRiskSummary(
  summary: Record<string, unknown> | null | undefined
): null | Record<string, unknown> {
  if (!summary) return null
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(summary)) {
    if (RISK_SUMMARY_FORBIDDEN_KEYS.has(key)) continue
    result[key] = redactRiskSummaryValue(value)
  }
  return result
}

function redactRiskSummaryValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => redactRiskSummaryValue(item))
  }
  if (value && typeof value === "object") {
    return redactRiskSummary(value as Record<string, unknown>)
  }
  return value
}

function assertRequestMatchesActionPlan(
  request: ApprovalRequestRecord,
  actionPlan: ActionPlanRecordRecord | null
): void {
  if (!actionPlan) return
  if (
    (actionPlan.status as ActionPlanStatus) !==
      ActionPlanStatus.REQUIRES_APPROVAL ||
    actionPlan.configHash !== request.configHash
  ) {
    throw new BadRequestException({
      code: "APPROVAL_REQUEST_STATE_CONFLICT",
      message:
        "ApprovalRequest no longer matches an active ActionPlan requiring approval."
    })
  }
}

function mapRequestToDto(record: ApprovalRequestRecord): ApprovalRequestDto {
  return {
    actionPlanId: record.actionPlanId ?? null,
    configHash: record.configHash,
    createdAt: toIsoString(record.createdAt),
    datasetVersionId: record.datasetVersionId ?? null,
    decidedAt: toIsoStringOrNull(record.decidedAt),
    decidedByUserId: record.decidedByUserId ?? null,
    decidedDecisionId: record.decidedDecisionId ?? null,
    expiresAt: toIsoStringOrNull(record.expiresAt),
    id: record.id,
    policyVersion: record.policyVersion,
    projectId: record.projectId,
    reason: record.reason,
    requestedByUserId: record.requestedByUserId,
    requiredRole: record.requiredRole,
    riskSummary: record.riskSummary ?? null,
    status: record.status as ApprovalStatus,
    updatedAt: toIsoString(record.updatedAt)
  }
}

function mapDecisionToDto(record: ApprovalDecisionRecord): ApprovalDecisionDto {
  return {
    approvalRequestId: record.approvalRequestId,
    configHash: record.configHash,
    createdAt: toIsoString(record.createdAt),
    decidedByUserId: record.decidedByUserId,
    decision: record.decision as ApprovalStatus,
    id: record.id,
    policyVersion: record.policyVersion,
    reason: record.reason ?? null
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}

function toIsoStringOrNull(
  value: Date | null | string | undefined
): null | string {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : value
}
