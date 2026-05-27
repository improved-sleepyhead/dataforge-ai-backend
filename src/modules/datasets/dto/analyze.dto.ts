import { IsOptional, IsString, Matches, MaxLength } from "class-validator"

/**
 * Request DTO for `POST /dataset-versions/:versionId/analyze`. The endpoint
 * dispatches an `ANALYZE_ONLY` PlatformJob; backend never reads the dataset
 * archive and must never accept artifact references in this payload.
 */
export class AnalyzeDatasetVersionDto {
  /**
   * Caller-supplied idempotency key. When present and equal to the
   * idempotency key of a still-active ANALYZE_ONLY job for the same
   * DatasetVersion, backend returns the existing job instead of creating a
   * duplicate.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message:
      "idempotencyKey must contain only alphanumerics, dot, underscore or dash"
  })
  idempotencyKey?: string
}

export interface AnalyzeDatasetVersionResponseDto {
  /** Returns true when an existing active job was reused for idempotency. */
  alreadyActive: boolean
  datasetVersionId: string
  jobId: string
  jobType: "ANALYZE_ONLY"
  status: string
}
