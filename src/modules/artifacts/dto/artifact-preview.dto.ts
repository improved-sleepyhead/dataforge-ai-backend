export class ArtifactPreviewDto {
  id: string
  kind: string
  visibility: string
  schemaVersion?: null | string
  contentType?: null | string
  sizeBytes?: null | string
  sha256?: null | string
  hasSummary: boolean
  summary?: null | Record<string, unknown>
  signedDownloadAvailable: boolean
}
