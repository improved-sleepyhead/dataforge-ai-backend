import { IsBoolean, IsObject, IsOptional } from "class-validator"

/**
 * Body for POST /dataset-versions/:versionId/promote.
 *
 * The endpoint walks one step in the promotion path (REVIEW_REQUIRED -> APPROVED
 * or APPROVED -> TRAINING_READY) — the target state is derived from the
 * current state, not from the request, to keep clients honest.
 *
 * `validationGatesPassed` lets the caller acknowledge that validation
 * artifacts referenced in `validationGates` have passed. Backend will run the
 * workflow gate which already requires this for TRAINING_READY (PRD section 3.8).
 */
export class PromoteDatasetVersionDto {
  @IsOptional()
  @IsBoolean()
  validationGatesPassed?: boolean

  @IsOptional()
  @IsObject()
  validationGatesSummary?: Record<string, unknown>
}
