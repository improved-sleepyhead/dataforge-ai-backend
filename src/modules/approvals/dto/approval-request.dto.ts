import type { ApprovalStatus } from "../approval-state-machine"

/**
 * Public DTO returned for ApprovalRequest. PRD §5.9 / §4 schema.
 *
 * The riskSummary returned through this DTO has already been redacted by the
 * service layer; the field is `Record<string, unknown> | null` because the
 * exact schema lives in dataforgeai-contracts.
 */
export interface ApprovalRequestDto {
  id: string
  projectId: string
  actionPlanId: null | string
  datasetVersionId: null | string
  status: ApprovalStatus
  reason: string
  riskSummary: null | Record<string, unknown>
  requiredRole: string
  policyVersion: string
  configHash: string
  requestedByUserId: string
  expiresAt: null | string
  decidedAt: null | string
  decidedByUserId: null | string
  decidedDecisionId: null | string
  createdAt: string
  updatedAt: string
}
