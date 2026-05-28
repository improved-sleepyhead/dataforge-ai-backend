import { IsOptional, IsString } from "class-validator"

export class ExportPackageSignedDownloadUrlDto {
  /** Defaults to the package primary artifact when omitted. */
  @IsOptional()
  @IsString()
  artifactId?: string
}
