import type { GlobalRole } from "src/common/constants/roles.constants"

import type { DatasetVersionState } from "../dataset-version-state-machine"

/**
 * Frontend-facing available-actions response for a DatasetVersion.
 *
 * Aligned with PRD §1.2.1 and §9.2.1 "Backend available-actions response".
 *
 * The response is intentionally UI-shaped:
 *   - `availableActions` is a flat boolean map per workflow button;
 *   - `disabledReasons` only contains entries for disabled actions and
 *     carries a short human-readable string suitable for tooltips/callouts;
 *   - no signed URLs, secrets, raw policy payloads, service signatures or
 *     internal gate codes are exposed.
 *
 * Stable workflow gate codes used by the backend itself live in
 * `DatasetWorkflowPermissionService.WorkflowGate` and are mapped to friendly
 * messages by the controller before they are returned to the frontend.
 */
export interface DatasetVersionAvailableActionsResponseDto {
  availableActions: DatasetVersionAvailableActionsMapDto
  datasetId: string
  datasetVersionId: string
  disabledReasons: DatasetVersionDisabledReasonsMapDto
  effectiveRoles: readonly GlobalRole[]
  projectId: string
  state: DatasetVersionState
}

export interface DatasetVersionAvailableActionsMapDto {
  canApproveDataQuality: boolean
  canApprovePrivacyRisk: boolean
  canCreateActionPlan: boolean
  canCreateExport: boolean
  canExecuteActionPlan: boolean
  canPromoteVersion: boolean
  canRequestApproval: boolean
  canRunAnalyze: boolean
  canViewRestrictedArtifacts: boolean
}

/**
 * Only disabled actions appear in this map; allowed actions are omitted to
 * keep the payload small and unambiguous for the frontend.
 */
export type DatasetVersionDisabledReasonsMapDto = Partial<
  Record<keyof DatasetVersionAvailableActionsMapDto, string>
>
