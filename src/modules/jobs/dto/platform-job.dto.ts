import type { PlatformJobStatus } from "../job-state-machine"

/**
 * Frontend-facing PlatformJob response (PRD §5.7). Sensitive fields such as
 * service signatures, raw request payloads and compute internals are never
 * exposed.
 */
export interface PlatformJobDto {
  actionPlanId: null | string
  computeRunId: null | string
  createdAt: string
  datasetId: null | string
  datasetVersionId: null | string
  errorCode: null | string
  errorMessage: null | string
  finishedAt: null | string
  id: string
  jobType: string
  organizationId: string
  progress: null | number
  projectId: string
  requestedByUserId: string
  retryable: boolean | null
  stage: null | string
  stageLabel: null | string
  startedAt: null | string
  status: PlatformJobStatus
  stepCount: null | number
  stepIndex: null | number
}

export interface PlatformJobListItemDto {
  createdAt: string
  datasetVersionId: null | string
  finishedAt: null | string
  id: string
  jobType: string
  progress: null | number
  stage: null | string
  status: PlatformJobStatus
}

export interface PlatformJobListResponseDto {
  items: PlatformJobListItemDto[]
}
