export class DatasetDto {
  id: string
  projectId: string
  createdByUserId: string
  slug: string
  name: string
  description?: null | string
  domain?: null | string
  primaryTaskType: string
  targetLabel?: null | string
  modalities: string[]
  riskProfile?: null | string
  status: string
  createdAt?: string
  updatedAt?: string
}
