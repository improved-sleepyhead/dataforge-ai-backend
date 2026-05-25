import type {
  DatasetRecord,
  DatasetVersionRecord
} from "../../prisma/prisma.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import { DatasetDto } from "./dto/dataset.dto"
import { DatasetVersionDto } from "./dto/dataset-version.dto"

export function mapDatasetToDto(dataset: DatasetRecord): DatasetDto {
  return {
    createdAt: toIsoString(dataset.createdAt),
    createdByUserId: dataset.createdByUserId,
    description: dataset.description ?? null,
    domain: dataset.domain ?? null,
    id: dataset.id,
    modalities: dataset.modalities,
    name: dataset.name,
    primaryTaskType: dataset.primaryTaskType,
    projectId: dataset.projectId,
    riskProfile: dataset.riskProfile ?? null,
    slug: dataset.slug,
    status: dataset.status,
    targetLabel: dataset.targetLabel ?? null,
    updatedAt: toIsoString(dataset.updatedAt)
  }
}

export function mapDatasetVersionToDto(
  version: DatasetVersionRecord
): DatasetVersionDto {
  return {
    createdAt: toIsoString(version.createdAt),
    createdByJobId: version.createdByJobId ?? null,
    createdByUserId: version.createdByUserId,
    datasetId: version.datasetId,
    decisionPolicyVersion: version.decisionPolicyVersion ?? null,
    id: version.id,
    inputManifestHash: version.inputManifestHash ?? null,
    outputManifestHash: version.outputManifestHash ?? null,
    parentVersionId: version.parentVersionId ?? null,
    policyVersion: version.policyVersion ?? null,
    sourceActionPlanId: version.sourceActionPlanId ?? null,
    state: version.state as DatasetVersionState,
    summary: version.summary ?? null,
    updatedAt: toIsoString(version.updatedAt),
    versionName: version.versionName
  }
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (!value) return undefined
  return value instanceof Date ? value.toISOString() : value
}
