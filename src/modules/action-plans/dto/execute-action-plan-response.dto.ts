/**
 * Response DTO for POST /action-plans/:actionPlanId/execute.
 */
export interface ExecuteActionPlanResponseDto {
  /** True when an active APPLY_SELECTED_ACTIONS job already exists or was returned via idempotencyKey. */
  alreadyActive: boolean
  actionPlanId: string
  jobId: string
  jobType: "APPLY_SELECTED_ACTIONS"
  status: string
}
