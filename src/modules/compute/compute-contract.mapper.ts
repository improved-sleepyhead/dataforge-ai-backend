import type {
  ComputeActionPlanPreviewRequestDto,
  ComputeAnalyzeRequestDto,
  ComputeApplySelectedActionsRequestDto,
  ComputeArtifactRefDto,
  ComputeCallbackDto,
  ComputeExportPackageRequestDto,
  ComputePolicyDto
} from "./dto/compute-contract.dto"

/**
 * Backend domain inputs accepted by the workflow services. The mapper
 * exists so workflow services do not assemble compute payload by hand and
 * Python contract changes stay localised.
 */

export interface BackendArtifactRef {
  artifactId?: string
  kind: string
  schemaVersion?: string
  sha256?: string
  uri: string
}

export interface BackendComputeContext {
  callbackEndpoint: string
  datasetId: string
  datasetVersionId: string
  organizationId: string
  platformJobId: string
  policyVersion: string
  projectId: string
  riskProfile: string
}

export interface BackendAnalyzeInput extends BackendComputeContext {
  optionalPredictionArtifacts?: BackendArtifactRef[]
  sourceArtifacts: BackendArtifactRef[]
}

export interface BackendActionPlanPreviewInput extends BackendComputeContext {
  configHash: string
  selectedRecommendationIds: string[]
}

export interface BackendApplySelectedActionsInput
  extends BackendComputeContext {
  actionPlanArtifact: BackendArtifactRef
  /** Approval context (PRD §3.7). Required iff ActionPlan required approval. */
  approval?: {
    approvalDecisionId: string
    approvalPolicyVersion: string
    approvalRequestId: string
    approvedAtIso: string
    approvedByUserId: string
  }
  configHash: string
}

export interface BackendExportInput extends BackendComputeContext {
  exportFormat: string
}

export function mapAnalyzeRequest(
  input: BackendAnalyzeInput
): ComputeAnalyzeRequestDto {
  return {
    callback: mapCallback(input.callbackEndpoint),
    dataset_id: input.datasetId,
    dataset_version_id: input.datasetVersionId,
    mode: "ANALYZE_ONLY",
    optional_prediction_artifacts:
      input.optionalPredictionArtifacts?.map(mapArtifact),
    organization_id: input.organizationId,
    platform_job_id: input.platformJobId,
    policy: mapPolicy(input),
    project_id: input.projectId,
    source_artifacts: input.sourceArtifacts.map(mapArtifact)
  }
}

export function mapActionPlanPreviewRequest(
  input: BackendActionPlanPreviewInput
): ComputeActionPlanPreviewRequestDto {
  return {
    callback: mapCallback(input.callbackEndpoint),
    config_hash: input.configHash,
    dataset_id: input.datasetId,
    dataset_version_id: input.datasetVersionId,
    organization_id: input.organizationId,
    platform_job_id: input.platformJobId,
    policy: mapPolicy(input),
    project_id: input.projectId,
    selected_recommendation_ids: [...input.selectedRecommendationIds]
  }
}

export function mapApplySelectedActionsRequest(
  input: BackendApplySelectedActionsInput
): ComputeApplySelectedActionsRequestDto {
  return {
    action_plan_artifact: mapArtifact(input.actionPlanArtifact),
    approval: input.approval
      ? {
          approval_decision_id: input.approval.approvalDecisionId,
          approval_policy_version: input.approval.approvalPolicyVersion,
          approval_request_id: input.approval.approvalRequestId,
          approved_at: input.approval.approvedAtIso,
          approved_by_user_id: input.approval.approvedByUserId
        }
      : undefined,
    callback: mapCallback(input.callbackEndpoint),
    config_hash: input.configHash,
    dataset_id: input.datasetId,
    dataset_version_id: input.datasetVersionId,
    organization_id: input.organizationId,
    platform_job_id: input.platformJobId,
    policy: mapPolicy(input),
    project_id: input.projectId
  }
}

export function mapExportPackageRequest(
  input: BackendExportInput
): ComputeExportPackageRequestDto {
  return {
    callback: mapCallback(input.callbackEndpoint),
    dataset_id: input.datasetId,
    dataset_version_id: input.datasetVersionId,
    export_format: input.exportFormat,
    organization_id: input.organizationId,
    platform_job_id: input.platformJobId,
    policy: mapPolicy(input),
    project_id: input.projectId
  }
}

function mapArtifact(artifact: BackendArtifactRef): ComputeArtifactRefDto {
  return {
    artifact_id: artifact.artifactId,
    kind: artifact.kind,
    schema_version: artifact.schemaVersion,
    sha256: artifact.sha256,
    uri: artifact.uri
  }
}

function mapCallback(endpoint: string): ComputeCallbackDto {
  return { job_event_endpoint: endpoint }
}

function mapPolicy(input: BackendComputeContext): ComputePolicyDto {
  return {
    policy_version: input.policyVersion,
    risk_profile: input.riskProfile
  }
}
