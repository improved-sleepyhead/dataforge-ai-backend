import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength
} from "class-validator"

/**
 * Request body for `POST /upload-sessions/:uploadSessionId/complete`.
 *
 * Backend uses these fields to validate that the object that landed in the
 * scoped target prefix matches the session metadata (PRD §3.2/§5.5). The
 * payload is intentionally small — backend never accepts the raw file body.
 */
export class CompleteUploadSessionDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: "clientSha256 must be a 64-character lowercase hex string"
  })
  clientSha256?: string

  @IsOptional()
  @IsString()
  @MinLength(1)
  contentType?: string

  @IsInt()
  @Min(1)
  sizeBytes!: number

  /** Object key uploaded by the client. Must match the session target. */
  @IsString()
  @MinLength(1)
  uploadedObjectKey!: string
}
