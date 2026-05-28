/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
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
import { ActionPlanStatus } from "../action-plans/action-plan-state-machine"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { ApprovalPolicyService } from "./approval-policy.service"
import { ApprovalStatus } from "./approval-state-machine"
import { ApprovalsService } from "./approvals.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const ACTION_PLAN_ID = "ap_1"
const VERSION_ID = "dv_1"

const project: ProjectRecord = {
  createdAt: "2026-05-28T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud",
  organizationId: ORG_ID,
  policyVersion: "banking_strict_v1",
  riskProfile: "BANKING_STRICT",
  slug: "fraud",
  updatedAt: "2026-05-28T00:00:00.000Z"
}

function buildActionPlan(
  overrides: Partial<ActionPlanRecordRecord> = {}
): ActionPlanRecordRecord {
  return {
    actionPlanArtifactId: "art_plan",
    approvalRequestId: null,
    configHash: "hash_1",
    createdAt: "2026-05-28T00:00:00.000Z",
    createdByUserId: "user_owner",
    datasetId: "dataset_1",
    decisionReportArtifactId: "art_decision",
    methodOverrides: null,
    policyVersion: "banking_strict_v1",
    projectId: PROJECT_ID,
    requiredApproverRole: "RISK_OFFICER",
    requiresApproval: true,
    riskSummary: null,
    selectedRecommendationIds: ["rec_pii_1"],
    sourceDatasetVersionId: VERSION_ID,
    status: ActionPlanStatus.REQUIRES_APPROVAL,
    targetDatasetVersionId: null,
    targetVersionName: null,
    updatedAt: "2026-05-28T00:00:00.000Z",
    validationGates: null,
    id: ACTION_PLAN_ID,
    ...overrides
  } as ActionPlanRecordRecord
}

interface FakePrismaState {
  actionPlans: Map<string, ActionPlanRecordRecord>
  approvalRequests: Map<string, ApprovalRequestRecord>
  approvalDecisions: ApprovalDecisionRecord[]
  audit: AuditEventWriteData[]
  memberships: MembershipRecord[]
  projects: Map<string, ProjectRecord>
}

function buildPrismaStub(initial: Partial<FakePrismaState>) {
  const state: FakePrismaState = {
    actionPlans: initial.actionPlans ?? new Map(),
    approvalDecisions: initial.approvalDecisions ?? [],
    approvalRequests: initial.approvalRequests ?? new Map(),
    audit: initial.audit ?? [],
    memberships: initial.memberships ?? [],
    projects: initial.projects ?? new Map([[project.id, project]])
  }

  let nextRequestId = 1
  let nextDecisionId = 1
  let nextAuditId = 1

  const stub = {
    state,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn(stub),
    actionPlanRecord: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(state.actionPlans.get(where.id) ?? null),
      update: ({
        data,
        where
      }: {
        data: Partial<ActionPlanRecordRecord>
        where: { id: string }
      }) => {
        const current = state.actionPlans.get(where.id)
        if (!current) throw new Error("ActionPlan not found in stub")
        const next = { ...current, ...data } as ActionPlanRecordRecord
        state.actionPlans.set(where.id, next)
        return Promise.resolve(next)
      }
    },
    approvalDecision: {
      count: ({ where }: { where: { approvalRequestId: string } }) =>
        Promise.resolve(
          state.approvalDecisions.filter(
            d => d.approvalRequestId === where.approvalRequestId
          ).length
        ),
      create: ({ data }: { data: ApprovalDecisionWriteData }) => {
        const record: ApprovalDecisionRecord = {
          ...(data as ApprovalDecisionRecord),
          createdAt: new Date("2026-05-28T01:00:00.000Z").toISOString(),
          id: `dec_${nextDecisionId++}`
        }
        state.approvalDecisions.push(record)
        return Promise.resolve(record)
      }
    },
    approvalRequest: {
      create: ({ data }: { data: ApprovalRequestWriteData }) => {
        const record: ApprovalRequestRecord = {
          ...(data as ApprovalRequestRecord),
          createdAt: new Date("2026-05-28T00:30:00.000Z").toISOString(),
          decidedAt: null,
          decidedByUserId: null,
          decidedDecisionId: null,
          id: `req_${nextRequestId++}`,
          status: data.status ?? ApprovalStatus.PENDING,
          updatedAt: new Date("2026-05-28T00:30:00.000Z").toISOString()
        }
        state.approvalRequests.set(record.id, record)
        return Promise.resolve(record)
      },
      findMany: ({
        cursor,
        skip = 0,
        take = 100,
        where
      }: {
        cursor?: { id: string }
        skip?: number
        take?: number
        where: Record<string, unknown>
      }) => {
        let rows = [...state.approvalRequests.values()].sort((a, b) =>
          (b.createdAt as string).localeCompare(a.createdAt as string)
        )
        rows = rows.filter(row => matchesWhere(row, where))
        if (cursor) {
          const idx = rows.findIndex(row => row.id === cursor.id)
          if (idx >= 0) rows = rows.slice(idx + skip)
        }
        return Promise.resolve(rows.slice(0, take))
      },
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(state.approvalRequests.get(where.id) ?? null),
      update: ({
        data,
        where
      }: {
        data: Partial<ApprovalRequestRecord>
        where: { id: string }
      }) => {
        const current = state.approvalRequests.get(where.id)
        if (!current) throw new Error("ApprovalRequest not found in stub")
        const next = {
          ...current,
          ...data,
          updatedAt: new Date("2026-05-28T01:00:00.000Z").toISOString()
        } as ApprovalRequestRecord
        if (next.decidedAt instanceof Date) {
          next.decidedAt = next.decidedAt.toISOString()
        }
        state.approvalRequests.set(where.id, next)
        return Promise.resolve(next)
      }
    },
    auditEvent: {
      create: ({ data }: { data: AuditEventWriteData }) => {
        state.audit.push({
          ...data,
          id: `audit_${nextAuditId++}`
        } as AuditEventWriteData)
        return Promise.resolve({})
      }
    },
    membership: {
      findMany: ({
        where
      }: {
        where: {
          organizationId?: string
          projectId?: null | string
          userId: string
        }
      }) =>
        Promise.resolve(
          state.memberships.filter(m => {
            if (m.userId !== where.userId) return false
            if ("projectId" in where) {
              if (where.projectId === null) {
                if (m.projectId !== null) return false
              } else if (where.projectId !== undefined) {
                if (m.projectId !== where.projectId) return false
              }
            }
            if (
              where.organizationId !== undefined &&
              m.organizationId !== where.organizationId
            ) {
              return false
            }
            return true
          })
        )
    },
    project: {
      findMany: ({ where }: { where: { organizationId: { in: string[] } } }) =>
        Promise.resolve(
          [...state.projects.values()].filter(p =>
            where.organizationId.in.includes(p.organizationId)
          )
        ),
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(state.projects.get(where.id) ?? null)
    }
  }
  return stub
}

function matchesWhere(
  row: ApprovalRequestRecord,
  where: Record<string, unknown>
): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (
      value &&
      typeof value === "object" &&
      "in" in (value as Record<string, unknown>)
    ) {
      const allowed = (value as { in: unknown[] }).in
      if (!allowed.includes((row as Record<string, unknown>)[key])) {
        return false
      }
    } else if ((row as Record<string, unknown>)[key] !== value) {
      return false
    }
  }
  return true
}

function membership(
  userId: string,
  role: GlobalRole,
  scope: "project" | "org" = "project"
): MembershipRecord {
  return {
    createdAt: "2026-05-28T00:00:00.000Z",
    id: `m_${userId}_${role}_${scope}`,
    organizationId: ORG_ID,
    projectId: scope === "project" ? PROJECT_ID : null,
    role,
    updatedAt: "2026-05-28T00:00:00.000Z",
    userId
  }
}

function user(role: GlobalRole, id = "user_decider"): CurrentUserPayload {
  return { email: `${id}@test`, id, name: id, role } as CurrentUserPayload
}

function buildService(
  stub: ReturnType<typeof buildPrismaStub>
): ApprovalsService {
  const permissions = new ProjectWorkspacePermissionService(stub as never)
  const policy = new ApprovalPolicyService(permissions)
  return new ApprovalsService(policy, stub as never, permissions)
}

describe("ApprovalsService", () => {
  describe("requestForActionPlan", () => {
    it("creates a PENDING ApprovalRequest, links it to the ActionPlan and writes APPROVAL_REQUESTED audit", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([
          [ACTION_PLAN_ID, buildActionPlan({ status: ActionPlanStatus.DRAFT })]
        ]),
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      const service = buildService(stub)
      const result = await service.requestForActionPlan(
        ACTION_PLAN_ID,
        { reason: "PII redaction needs RISK_OFFICER review." },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )

      expect(result.status).toBe(ApprovalStatus.PENDING)
      expect(result.requiredRole).toBe("RISK_OFFICER")
      expect(result.configHash).toBe("hash_1")
      expect(result.policyVersion).toBe("banking_strict_v1")
      const linked = stub.state.actionPlans.get(ACTION_PLAN_ID)
      expect(linked.approvalRequestId).toBe(result.id)
      expect(linked.status).toBe(ActionPlanStatus.REQUIRES_APPROVAL)
      const audit = stub.state.audit.find(
        a => a.eventType === "APPROVAL_REQUESTED"
      )
      expect(audit?.metadata).toMatchObject({
        actionPlanId: ACTION_PLAN_ID,
        configHash: "hash_1",
        requiredRole: "RISK_OFFICER"
      })
    })

    it("returns 404 for users without project access", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([[ACTION_PLAN_ID, buildActionPlan()]]),
        memberships: []
      })
      const service = buildService(stub)
      await expect(
        service.requestForActionPlan(
          ACTION_PLAN_ID,
          { reason: "" },
          user(GlobalRole.ML_ENGINEER, "user_outsider")
        )
      ).rejects.toBeInstanceOf(NotFoundException)
    })

    it("rejects callers without approval:request permission (VIEWER)", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([[ACTION_PLAN_ID, buildActionPlan()]]),
        memberships: [membership("user_viewer", GlobalRole.VIEWER)]
      })
      const service = buildService(stub)
      await expect(
        service.requestForActionPlan(
          ACTION_PLAN_ID,
          { reason: "Try to escalate." },
          user(GlobalRole.VIEWER, "user_viewer")
        )
      ).rejects.toBeInstanceOf(ForbiddenException)
    })

    it("rejects ActionPlan that does not require approval", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([
          [
            ACTION_PLAN_ID,
            buildActionPlan({
              requiresApproval: false,
              requiredApproverRole: null,
              status: ActionPlanStatus.DRAFT
            })
          ]
        ]),
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      const service = buildService(stub)
      await expect(
        service.requestForActionPlan(
          ACTION_PLAN_ID,
          { reason: "force" },
          user(GlobalRole.ML_ENGINEER, "user_owner")
        )
      ).rejects.toMatchObject({
        response: { code: "ACTION_PLAN_REQUIRES_APPROVAL" }
      })
    })

    it("requires non-empty reason", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([[ACTION_PLAN_ID, buildActionPlan()]]),
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      const service = buildService(stub)
      await expect(
        service.requestForActionPlan(
          ACTION_PLAN_ID,
          { reason: "  " },
          user(GlobalRole.ML_ENGINEER, "user_owner")
        )
      ).rejects.toBeInstanceOf(BadRequestException)
    })

    it("redacts forbidden risk summary keys before persistence", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([[ACTION_PLAN_ID, buildActionPlan()]]),
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      const service = buildService(stub)
      const result = await service.requestForActionPlan(
        ACTION_PLAN_ID,
        {
          reason: "Privacy review.",
          riskSummary: {
            piiCount: 5,
            rawText: "leaky raw secret",
            ssn: "123-45-6789",
            details: { ocrText: "should be removed", level: "high" }
          }
        },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
      const stored = stub.state.approvalRequests.get(result.id)
      const summary = stored.riskSummary
      expect(summary).toEqual({
        piiCount: 5,
        details: { level: "high" }
      })
    })

    it("is idempotent: returns existing PENDING approval if linked", async () => {
      const stub = buildPrismaStub({
        actionPlans: new Map([
          [
            ACTION_PLAN_ID,
            buildActionPlan({
              approvalRequestId: "req_existing"
            })
          ]
        ]),
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      stub.state.approvalRequests.set("req_existing", {
        actionPlanId: ACTION_PLAN_ID,
        configHash: "hash_1",
        createdAt: "2026-05-28T00:00:00.000Z",
        decidedAt: null,
        decidedByUserId: null,
        decidedDecisionId: null,
        id: "req_existing",
        policyVersion: "banking_strict_v1",
        projectId: PROJECT_ID,
        reason: "first request",
        requestedByUserId: "user_owner",
        requiredRole: "RISK_OFFICER",
        riskSummary: null,
        status: ApprovalStatus.PENDING,
        updatedAt: "2026-05-28T00:00:00.000Z"
      } as ApprovalRequestRecord)
      const service = buildService(stub)
      const result = await service.requestForActionPlan(
        ACTION_PLAN_ID,
        { reason: "second" },
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
      expect(result.id).toBe("req_existing")
      expect(stub.state.approvalRequests.size).toBe(1)
    })
  })

  describe("decide", () => {
    function setupPendingRequest(
      stub: ReturnType<typeof buildPrismaStub>,
      requesterId = "user_owner"
    ): string {
      stub.state.actionPlans.set(
        ACTION_PLAN_ID,
        buildActionPlan({
          approvalRequestId: "req_1",
          status: ActionPlanStatus.REQUIRES_APPROVAL
        })
      )
      stub.state.approvalRequests.set("req_1", {
        actionPlanId: ACTION_PLAN_ID,
        configHash: "hash_1",
        createdAt: "2026-05-28T00:00:00.000Z",
        decidedAt: null,
        decidedByUserId: null,
        decidedDecisionId: null,
        id: "req_1",
        policyVersion: "banking_strict_v1",
        projectId: PROJECT_ID,
        reason: "PII",
        requestedByUserId: requesterId,
        requiredRole: "RISK_OFFICER",
        riskSummary: null,
        status: ApprovalStatus.PENDING,
        updatedAt: "2026-05-28T00:00:00.000Z"
      } as ApprovalRequestRecord)
      return "req_1"
    }

    it("APPROVED transitions request and ActionPlan and writes audit", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_risk", GlobalRole.RISK_OFFICER),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const service = buildService(stub)
      const { decision, request } = await service.decide(
        reqId,
        { decision: ApprovalStatus.APPROVED },
        user(GlobalRole.RISK_OFFICER, "user_risk")
      )
      expect(decision.decision).toBe(ApprovalStatus.APPROVED)
      expect(request.status).toBe(ApprovalStatus.APPROVED)
      expect(request.decidedDecisionId).toBe(decision.id)
      const ap = stub.state.actionPlans.get(ACTION_PLAN_ID)
      expect(ap.status).toBe(ActionPlanStatus.APPROVED)
      const audit = stub.state.audit.find(
        a => a.eventType === "APPROVAL_DECISION_RECORDED"
      )
      expect(audit?.metadata).toMatchObject({
        approvalRequestId: reqId,
        decision: ApprovalStatus.APPROVED,
        configHash: "hash_1"
      })
    })

    it("REJECTED requires reason and moves ActionPlan to REJECTED", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_risk", GlobalRole.RISK_OFFICER),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.REJECTED },
          user(GlobalRole.RISK_OFFICER, "user_risk")
        )
      ).rejects.toBeInstanceOf(BadRequestException)

      const { request } = await service.decide(
        reqId,
        { decision: ApprovalStatus.REJECTED, reason: "Privacy gate failed." },
        user(GlobalRole.RISK_OFFICER, "user_risk")
      )
      expect(request.status).toBe(ApprovalStatus.REJECTED)
      expect(stub.state.actionPlans.get(ACTION_PLAN_ID).status).toBe(
        ActionPlanStatus.REJECTED
      )
    })

    it("blocks self-approval on privacy-sensitive ActionPlans (ML_ENGINEER cannot approve own request even with combined permissions)", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_owner", GlobalRole.ML_ENGINEER),
          membership("user_owner", GlobalRole.RISK_OFFICER)
        ]
      })
      const reqId = setupPendingRequest(stub, "user_owner")
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.APPROVED },
          user(GlobalRole.ML_ENGINEER, "user_owner")
        )
      ).rejects.toMatchObject({
        response: { code: "APPROVAL_SELF_DECISION_FORBIDDEN" }
      })
    })

    it("blocks deciders without approval:decide_privacy_risk for RISK_OFFICER requests", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_steward", GlobalRole.DATA_STEWARD),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.APPROVED },
          user(GlobalRole.DATA_STEWARD, "user_steward")
        )
      ).rejects.toMatchObject({
        response: { code: "APPROVAL_REQUIRED_ROLE_MISSING" }
      })
    })

    it("rejects re-deciding terminal request", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_risk", GlobalRole.RISK_OFFICER),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const service = buildService(stub)
      await service.decide(
        reqId,
        { decision: ApprovalStatus.APPROVED },
        user(GlobalRole.RISK_OFFICER, "user_risk")
      )
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.REJECTED, reason: "late" },
          user(GlobalRole.RISK_OFFICER, "user_risk")
        )
      ).rejects.toMatchObject({
        response: { code: "APPROVAL_REQUEST_TERMINAL" }
      })
    })

    it("rejects unsupported decision values (CANCELLED via API)", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_risk", GlobalRole.RISK_OFFICER),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: "CANCELLED" as never },
          user(GlobalRole.RISK_OFFICER, "user_risk")
        )
      ).rejects.toBeInstanceOf(BadRequestException)
    })

    it("rejects stale approval when linked ActionPlan was superseded or configHash drifted", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_risk", GlobalRole.RISK_OFFICER),
          membership("user_owner", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub)
      const ap = stub.state.actionPlans.get(ACTION_PLAN_ID)
      stub.state.actionPlans.set(ACTION_PLAN_ID, {
        ...ap,
        configHash: "hash_DIFFERENT",
        status: ActionPlanStatus.SUPERSEDED
      })
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.APPROVED },
          user(GlobalRole.RISK_OFFICER, "user_risk")
        )
      ).rejects.toMatchObject({
        response: { code: "APPROVAL_REQUEST_STATE_CONFLICT" }
      })
      expect(stub.state.approvalRequests.get(reqId)?.status).toBe(
        ApprovalStatus.PENDING
      )
    })

    it("blocks privacy approval by ActionPlan author even when request was filed by another user", async () => {
      const stub = buildPrismaStub({
        memberships: [
          membership("user_owner", GlobalRole.RISK_OFFICER),
          membership("user_requester", GlobalRole.ML_ENGINEER)
        ]
      })
      const reqId = setupPendingRequest(stub, "user_requester")
      const service = buildService(stub)
      await expect(
        service.decide(
          reqId,
          { decision: ApprovalStatus.APPROVED },
          user(GlobalRole.RISK_OFFICER, "user_owner")
        )
      ).rejects.toMatchObject({
        response: { code: "APPROVAL_SELF_DECISION_FORBIDDEN" }
      })
    })
  })

  describe("getById and list", () => {
    it("getById returns 404 for users without project access", async () => {
      const stub = buildPrismaStub({})
      stub.state.approvalRequests.set("req_X", {
        actionPlanId: null,
        configHash: "h",
        createdAt: "2026-05-28T00:00:00.000Z",
        decidedAt: null,
        decidedByUserId: null,
        decidedDecisionId: null,
        id: "req_X",
        policyVersion: "p",
        projectId: PROJECT_ID,
        reason: "r",
        requestedByUserId: "user_owner",
        requiredRole: "RISK_OFFICER",
        riskSummary: null,
        status: ApprovalStatus.PENDING,
        updatedAt: "2026-05-28T00:00:00.000Z"
      } as ApprovalRequestRecord)
      const service = buildService(stub)
      await expect(
        service.getById("req_X", user(GlobalRole.ML_ENGINEER, "user_outsider"))
      ).rejects.toBeInstanceOf(NotFoundException)
    })

    it("list scopes to accessible projects only", async () => {
      const stub = buildPrismaStub({
        memberships: [membership("user_owner", GlobalRole.ML_ENGINEER)]
      })
      stub.state.approvalRequests.set("req_in_scope", {
        actionPlanId: null,
        configHash: "h",
        createdAt: "2026-05-28T01:00:00.000Z",
        decidedAt: null,
        decidedByUserId: null,
        decidedDecisionId: null,
        id: "req_in_scope",
        policyVersion: "p",
        projectId: PROJECT_ID,
        reason: "r",
        requestedByUserId: "user_owner",
        requiredRole: "RISK_OFFICER",
        riskSummary: null,
        status: ApprovalStatus.PENDING,
        updatedAt: "2026-05-28T00:00:00.000Z"
      } as ApprovalRequestRecord)
      stub.state.approvalRequests.set("req_other_project", {
        actionPlanId: null,
        configHash: "h",
        createdAt: "2026-05-28T02:00:00.000Z",
        decidedAt: null,
        decidedByUserId: null,
        decidedDecisionId: null,
        id: "req_other_project",
        policyVersion: "p",
        projectId: "project_other",
        reason: "r",
        requestedByUserId: "user_other",
        requiredRole: "RISK_OFFICER",
        riskSummary: null,
        status: ApprovalStatus.PENDING,
        updatedAt: "2026-05-28T00:00:00.000Z"
      } as ApprovalRequestRecord)
      const service = buildService(stub)
      const rows = await service.list(
        {},
        user(GlobalRole.ML_ENGINEER, "user_owner")
      )
      expect(rows.map(r => r.id)).toEqual(["req_in_scope"])
    })
  })
})
