import {
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MinLength
} from "class-validator"

export class CreateDatasetDto {
  @IsString()
  @MinLength(2)
  name: string

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string

  @IsOptional()
  @IsString()
  description?: string

  @IsOptional()
  @IsString()
  domain?: string

  @IsString()
  primaryTaskType: string

  @IsOptional()
  @IsString()
  targetLabel?: string

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  modalities: string[]

  @IsOptional()
  @IsString()
  riskProfile?: string
}
