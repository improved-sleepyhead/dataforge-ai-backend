import {
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength
} from "class-validator"

/**
 * Body for POST /dataset-versions/:versionId/supersede.
 *
 * `replacementVersionId` is optional (the replacement may not yet exist when
 * a version is administratively superseded), but when set the service
 * verifies it belongs to the same dataset and is non-terminal.
 */
export class SupersedeDatasetVersionDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: "replacementVersionId must be a stable identifier"
  })
  replacementVersionId?: string

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  reason?: string
}
