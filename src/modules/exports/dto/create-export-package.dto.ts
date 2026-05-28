import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength
} from "class-validator"

import { SUPPORTED_EXPORT_FORMATS } from "../export-policy.service"

/**
 * Body for POST /dataset-versions/:versionId/export-packages.
 *
 * The frontend chooses an exportFormat from the supported allow-list.
 * Optional metadata is a redacted-friendly key/value bag the backend echoes
 * onto the ExportPackageRecord — it MUST NOT contain raw PII (audit/redact
 * happens in the service layer).
 */
export class CreateExportPackageDto {
  @IsString()
  @IsIn(SUPPORTED_EXPORT_FORMATS, {
    message: `exportFormat must be one of ${SUPPORTED_EXPORT_FORMATS.join(",")}`
  })
  exportFormat!: string

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  notes?: string
}
