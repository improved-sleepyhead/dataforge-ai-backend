import { ArtifactDto } from "./dto/artifact.dto"
import { ArtifactPreviewDto } from "./dto/artifact-preview.dto"

export interface ArtifactRecordLike {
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
  sizeBytes?: bigint | null | number | string
  contentType?: null | string
  schemaVersion?: null | string
  visibility: string
  isImmutable: boolean
  metadata?: Record<string, unknown> | null
  createdAt?: Date | string
}

export function mapArtifactToDto(artifact: ArtifactRecordLike): ArtifactDto {
  return {
    bucket: artifact.bucket,
    contentType: artifact.contentType ?? null,
    createdAt: toIsoString(artifact.createdAt),
    datasetId: artifact.datasetId ?? null,
    datasetVersionId: artifact.datasetVersionId ?? null,
    id: artifact.id,
    isImmutable: artifact.isImmutable,
    kind: artifact.kind,
    objectKey: artifact.objectKey,
    organizationId: artifact.organizationId,
    platformJobId: artifact.platformJobId ?? null,
    projectId: artifact.projectId,
    schemaVersion: artifact.schemaVersion ?? null,
    sha256: artifact.sha256 ?? null,
    sizeBytes: toSizeString(artifact.sizeBytes),
    uri: artifact.uri,
    visibility: artifact.visibility
  }
}

export function mapArtifactToPreviewDto(
  artifact: ArtifactRecordLike,
  options: { signedDownloadAvailable: boolean }
): ArtifactPreviewDto {
  const summary = pickSummaryFromMetadata(artifact.metadata)
  return {
    contentType: artifact.contentType ?? null,
    hasSummary: summary !== null,
    id: artifact.id,
    kind: artifact.kind,
    schemaVersion: artifact.schemaVersion ?? null,
    sha256: artifact.sha256 ?? null,
    signedDownloadAvailable: options.signedDownloadAvailable,
    sizeBytes: toSizeString(artifact.sizeBytes),
    summary,
    visibility: artifact.visibility
  }
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (!value) return undefined
  return value instanceof Date ? value.toISOString() : value
}

function toSizeString(
  value: bigint | null | number | string | undefined
): null | string {
  if (value === undefined || value === null) return null
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : null
  return value
}

function pickSummaryFromMetadata(
  metadata: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null
  const summary = metadata.summary
  if (summary && typeof summary === "object" && !Array.isArray(summary)) {
    return summary as Record<string, unknown>
  }
  return null
}
