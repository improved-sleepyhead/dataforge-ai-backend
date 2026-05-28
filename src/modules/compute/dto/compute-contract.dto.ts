/**
 * Outbound compute contract DTOs (PRD §3.3 Compute request contract +
 * §6.3 endpoints). These shapes are the wire contract between backend and
 * Python ML Service. We keep them as plain interfaces so they can be
 * regenerated from the shared `dataforgeai-contracts` repo later without
 * code changes here.
 */

export interface ComputeArtifactRefDto {
  artifact_id?: string
  kind: string
  schema_version?: string
  sha256?: string
  uri: string
}

export interface ComputePolicyDto {
  policy_version: string
  risk_profile: string
}

export interface ComputeCallbackDto {
  job_event_endpoint: string
}

export interface ComputeAnalyzeRequestDto {
  callback: ComputeCallbackDto
  dataset_id: string
  dataset_version_id: string
  mode: "ANALYZE_ONLY"
  optional_prediction_artifacts?: ComputeArtifactRefDto[]
  organization_id: string
  platform_job_id: string
  policy: ComputePolicyDto
  project_id: string
  source_artifacts: ComputeArtifactRefDto[]
}

export interface ComputeActionPlanPreviewRequestDto {
  callback: ComputeCallbackDto
  config_hash: string
  dataset_id: string
  dataset_version_id: string
  organization_id: string
  platform_job_id: string
  policy: ComputePolicyDto
  project_id: string
  selected_recommendation_ids: string[]
}

export interface ComputeApplySelectedActionsRequestDto {
  action_plan_artifact: ComputeArtifactRefDto
  /** Approval context (PRD §3.7) — present iff ActionPlan required approval. */
  approval?: {
    approval_decision_id: string
    approval_policy_version: string
    approval_request_id: string
    approved_at: string
    approved_by_user_id: string
  }
  callback: ComputeCallbackDto
  config_hash: string
  dataset_id: string
  dataset_version_id: string
  organization_id: string
  platform_job_id: string
  policy: ComputePolicyDto
  project_id: string
}

export interface ComputeExportPackageRequestDto {
  callback: ComputeCallbackDto
  dataset_id: string
  dataset_version_id: string
  export_format: string
  organization_id: string
  platform_job_id: string
  policy: ComputePolicyDto
  project_id: string
}

export interface ComputeJobAcceptedResponseDto {
  /** Compute Run id assigned by Python/Dagster (PlatformJob.computeRunId). */
  compute_run_id: string
  /** Echoed PlatformJob id for sanity checking. */
  platform_job_id: string
  /** Compute service confirms it accepted the job and dispatched it. */
  status: "ACCEPTED"
}

export interface ComputeHealthDto {
  status: "ok" | "unhealthy"
}

export interface ComputeVersionDto {
  service: string
  version: string
}

export interface ComputeCapabilitiesDto {
  capabilities: ComputeCapabilityDto[]
  policy_versions: string[]
}

export interface ComputeCapabilityDto {
  name: string
  schema_version: string
  version: string
}

export interface ComputeCancelResponseDto {
  compute_run_id: string
  status: "CANCEL_REQUESTED"
}
