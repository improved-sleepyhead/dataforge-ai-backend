import { IsInt, IsOptional, IsString, Max, Min } from "class-validator"

export class CursorPaginationQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string

  @IsInt()
  @IsOptional()
  @Max(100)
  @Min(1)
  limit?: number
}
