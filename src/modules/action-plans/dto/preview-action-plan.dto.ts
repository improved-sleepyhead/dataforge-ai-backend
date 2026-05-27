import { Type } from "class-transformer"
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested
} from "class-validator"

/**
 * Preview request DTO (PRD §5.8). Contract is intentionally small: backend
 * pulls the actual recommendation set from the source DecisionReport, the
 * frontend just sends ids it wants to apply (plus optional method overrides).
 */
export class MethodOverrideDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  recommendationId!: string

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  methodId!: string
}

export class PreviewActionPlanRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(256)
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9._:-]+$/, {
    each: true,
    message:
      "selectedRecommendationIds must contain only alphanumerics, dot, underscore, colon or dash"
  })
  selectedRecommendationIds!: string[]

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(256)
  @ValidateNested({ each: true })
  @Type(() => MethodOverrideDto)
  methodOverrides?: MethodOverrideDto[]

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message:
      "targetVersionName must contain only alphanumerics, dot, underscore or dash"
  })
  targetVersionName?: string
}
