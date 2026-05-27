import type { ApprovalStatus } from "../approval-state-machine"

/**
 * Public DTO returned for ApprovalDecision. Append-only — there is no update
 * path. configHash and policyVersion are echoed so the frontend can render
 * "approval invalidated by config change" reliably (PRD §3.6).
 */
export interface ApprovalDecisionDto {
  id: string
  approvalRequestId: string
  decision: ApprovalStatus
  decidedByUserId: string
  reason: null | string
  policyVersion: string
  configHash: string
  createdAt: string
}
