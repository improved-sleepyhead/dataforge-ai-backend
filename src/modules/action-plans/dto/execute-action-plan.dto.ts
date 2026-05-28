import { IsOptional, IsString, Matches, MaxLength } from "class-validator"

/**
 * Body for POST /action-plans/:actionPlanId/execute.
 *
 * Caller may supply an idempotencyKey scoped to the project so retries do
 * not produce duplicate APPLY_SELECTED_ACTIONS jobs. The action-plan id is
 * already in the URL, so the body is otherwise empty in MVP.
 */
export class ExecuteActionPlanDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "idempotencyKey must be alphanumerics, underscore or dash"
  })
  @MaxLength(64)
  idempotencyKey?: string
}
