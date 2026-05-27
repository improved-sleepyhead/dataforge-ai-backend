/**
 * Public response shape for upload-session endpoints. Aligned with PRD §5.5
 * "Create upload session response" and "Complete upload" responses.
 */
export interface UploadSessionTargetDto {
  bucket: string
  objectKey: string
}

export interface CreateUploadSessionResponseDto {
  datasetId: string
  expiresAt: string
  method: "PUT"
  status: UploadSessionStatusDto
  target: UploadSessionTargetDto
  uploadSessionId: string
  uploadUrl: string
}

export interface UploadSessionDto {
  completedArtifactId: null | string
  completedAt: null | string
  createdAt: string
  datasetId: string
  expiresAt: string
  failureReason: null | string
  requestedByUserId: string
  status: UploadSessionStatusDto
  target: UploadSessionTargetDto
  uploadSessionId: string
}

export type UploadSessionStatusDto =
  | "COMPLETED"
  | "CREATED"
  | "EXPIRED"
  | "FAILED"
  | "FAILED_CHECKSUM"
  | "UPLOADING"

/**
 * Response from a successful complete upload — surfaces the artifact and
 * RAW DatasetVersion that backend created in a single transaction.
 */
export interface CompleteUploadSessionResponseDto {
  artifactId: string
  datasetVersionId: string
  state: "RAW"
  uploadSession: UploadSessionDto
}
