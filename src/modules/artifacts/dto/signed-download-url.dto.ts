import { IsOptional, IsString, MaxLength } from "class-validator"

export class CreateSignedDownloadUrlDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  filenameHint?: string
}

export class SignedDownloadUrlResponseDto {
  artifactId: string
  url: string
  expiresAtIso: string
  expiresInSeconds: number
  visibility: string
}
