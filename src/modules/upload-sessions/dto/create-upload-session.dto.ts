import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength
} from "class-validator"

/**
 * Request body for `POST /datasets/:datasetId/upload-sessions`.
 *
 * The frontend never controls bucket or objectKey directly: backend chooses a
 * scoped target prefix (PRD §3.2/§9.3). All fields here are advisory hints
 * used to size the signed PUT URL and pre-record expected metadata.
 */
export class CreateUploadSessionDto {
  /** SHA-256 hex string the client intends to upload. Optional but encouraged. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: "clientSha256 must be a 64-character lowercase hex string"
  })
  clientSha256?: string

  @IsOptional()
  @IsString()
  @MinLength(1)
  expectedContentType?: string

  /** Expected upload size in bytes. */
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedSizeBytes?: number

  /** Optional file name shown to the client in audit/UI. Not used in objectKey. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message: "filename must contain only alphanumerics, dot, underscore or dash"
  })
  filename?: string
}
