export class ArtifactDto {
  id: string
  organizationId: string
  projectId: string
  datasetId?: null | string
  datasetVersionId?: null | string
  platformJobId?: null | string
  kind: string
  bucket: string
  objectKey: string
  uri: string
  sha256?: null | string
  sizeBytes?: null | string
  contentType?: null | string
  schemaVersion?: null | string
  visibility: string
  isImmutable: boolean
  createdAt?: string
}
