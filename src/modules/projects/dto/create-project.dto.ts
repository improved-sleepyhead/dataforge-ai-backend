import { IsOptional, IsString, Matches, MinLength } from "class-validator"

export class CreateProjectDto {
  @IsString()
  organizationId: string

  @IsString()
  @MinLength(2)
  name: string

  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug: string

  @IsOptional()
  @IsString()
  description?: string

  @IsOptional()
  @IsString()
  riskProfile?: string

  @IsOptional()
  @IsString()
  policyVersion?: string
}
