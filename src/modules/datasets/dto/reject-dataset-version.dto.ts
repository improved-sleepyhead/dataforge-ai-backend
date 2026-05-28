import { IsString, MaxLength, MinLength } from "class-validator"

/**
 * Body for POST /dataset-versions/:versionId/reject.
 *
 * Reason is required (PRD section 3.8 — "Rejection must include reason"); the
 * service stores it on the AuditEvent and on the DatasetVersion.summary so
 * the lineage view can surface it without exposing raw artifacts.
 */
export class RejectDatasetVersionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  reason!: string
}
