import { Type } from "class-transformer"
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min
} from "class-validator"

import { ApprovalStatus } from "../approval-state-machine"

const ALLOWED_STATUSES = Object.values(ApprovalStatus)

/**
 * Query parameters for GET /approval-requests.
 *
 * Backend always scopes the result to the requesting user's accessible
 * projects; `projectId` here is an optional further filter, not a way to
 * elevate access.
 */
export class ApprovalListQueryDto {
  @IsOptional()
  @IsIn(ALLOWED_STATUSES, {
    message: `status must be one of ${ALLOWED_STATUSES.join(",")}`
  })
  status?: ApprovalStatus

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "projectId must be a stable identifier"
  })
  projectId?: string

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "actionPlanId must be a stable identifier"
  })
  actionPlanId?: string

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "cursor must be a stable identifier"
  })
  cursor?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number
}
