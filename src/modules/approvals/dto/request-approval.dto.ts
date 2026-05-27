import {
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength
} from "class-validator"

/**
 * Body for POST /action-plans/:actionPlanId/approval-requests.
 *
 * Reason is required because PRD §3.6 mandates auditable explanation of why
 * the workflow gate was triggered. RiskSummary is optional and intentionally a
 * generic JSON object: it is redacted by the backend and not assumed to
 * contain any specific field shape.
 */
export class RequestActionPlanApprovalDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  reason!: string

  @IsOptional()
  @IsObject()
  riskSummary?: Record<string, unknown>
}
