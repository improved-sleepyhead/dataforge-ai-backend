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

import { ExportPackageStatus } from "../export-package-state-machine"

const ALLOWED_STATUSES = Object.values(ExportPackageStatus)

export class ExportPackageListQueryDto {
  @IsOptional()
  @IsIn(ALLOWED_STATUSES, {
    message: `status must be one of ${ALLOWED_STATUSES.join(",")}`
  })
  status?: ExportPackageStatus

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
