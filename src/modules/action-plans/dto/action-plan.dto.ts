import type { ActionPlanStatus } from "../action-plan-state-machine"

export interface ActionPlanDto {
  actionPlanArtifactId: string
  approvalRequestId: null | string
  configHash: string
  createdAt: string
  createdByUserId: string
  datasetId: string
  decisionReportArtifactId: null | string
  id: string
  policyVersion: string
  projectId: string
  requiredApproverRole: null | string
  requiresApproval: boolean
  riskSummary: null | Record<string, unknown>
  selectedRecommendationIds: string[]
  sourceDatasetVersionId: string
  status: ActionPlanStatus
  targetDatasetVersionId: null | string
  targetVersionName: null | string
  updatedAt: string
  validationGates: null | Record<string, unknown>
}
