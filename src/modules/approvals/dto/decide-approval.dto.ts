import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength
} from "class-validator"

import { ApprovalStatus } from "../approval-state-machine"

/**
 * Body for POST /approval-requests/:approvalRequestId/decisions.
 *
 * Decision is restricted to the user-facing values (APPROVED/REJECTED). The
 * service additionally enforces that REJECTED requires a reason — DTO-level
 * `IsOptional` is intentional so APPROVE without a reason is also valid.
 *
 * CANCELLED/EXPIRED are produced by system flows (timeout, ActionPlan
 * supersede), not by this endpoint, so the DTO does not accept them.
 */
const USER_DECISIONS = [
  ApprovalStatus.APPROVED,
  ApprovalStatus.REJECTED
] as const

export class DecideApprovalRequestDto {
  @IsIn(USER_DECISIONS, {
    message: `decision must be one of ${USER_DECISIONS.join(",")}`
  })
  decision!: (typeof USER_DECISIONS)[number]

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  reason?: string
}
