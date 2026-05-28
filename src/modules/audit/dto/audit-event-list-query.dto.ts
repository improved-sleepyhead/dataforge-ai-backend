import { Type } from "class-transformer"
import { IsInt, IsOptional, IsString, Matches, Max, Min } from "class-validator"

/**
 * Query parameters for GET /projects/:projectId/audit-events.
 *
 * Cursor pagination uses the audit row id; results are always ordered by
 * createdAt desc + id desc to keep the cursor stable across writes.
 */
export class AuditEventListQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{1,64}$/, {
    message: "eventType must be a stable identifier"
  })
  eventType?: string

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "entityId must be a stable identifier"
  })
  entityId?: string

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{1,32}$/, {
    message: "entityType must be a stable identifier"
  })
  entityType?: string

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
