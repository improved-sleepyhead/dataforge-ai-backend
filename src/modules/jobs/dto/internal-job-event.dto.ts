import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested
} from "class-validator"
import { Type } from "class-transformer"

/**
 * Inbound payload for `POST /internal/jobs/:jobId/events` (PRD §5.7).
 *
 * Backend never accepts raw file content; payload is metadata-only and is
 * further validated by ArtifactScopeValidator before any artifact upsert.
 */
export class InternalJobEventArtifactDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  kind!: string

  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  uri!: string

  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{32,128}$/, {
    message: "sha256 must be a hex digest"
  })
  sha256?: string

  @IsOptional()
  @IsString()
  @MaxLength(64)
  schemaVersion?: string
}

export class InternalJobEventDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  stage!: string

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  status!: string

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number

  @IsOptional()
  @IsInt()
  @Min(0)
  stepIndex?: number

  @IsOptional()
  @IsInt()
  @Min(1)
  stepCount?: number

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  message?: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  computeRunId?: string

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => InternalJobEventArtifactDto)
  artifacts?: InternalJobEventArtifactDto[]
}
