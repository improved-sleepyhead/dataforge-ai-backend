import { DatasetVersionState } from "../dataset-version-state-machine"

export class DatasetVersionDto {
  id: string
  datasetId: string
  parentVersionId?: null | string
  versionName: string
  state: DatasetVersionState
  createdByJobId?: null | string
  createdByUserId: string
  sourceActionPlanId?: null | string
  policyVersion?: null | string
  decisionPolicyVersion?: null | string
  inputManifestHash?: null | string
  outputManifestHash?: null | string
  summary?: null | Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}
