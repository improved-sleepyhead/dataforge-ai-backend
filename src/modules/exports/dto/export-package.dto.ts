import type { ExportPackageStatus } from "../export-package-state-machine"

/**
 * Public DTO returned for ExportPackageRecord (PRD §5.11).
 *
 * Backend never returns raw signed URLs from list/get endpoints — clients
 * obtain a fresh signed URL through POST /export-packages/:id/signed-download-url
 * which is audited per request.
 */
export interface ExportPackageDto {
  id: string
  organizationId: string
  projectId: string
  datasetId: string
  datasetVersionId: string
  createdByJobId: null | string
  createdByUserId: string
  status: ExportPackageStatus
  exportFormat: string
  artifactIds: string[]
  policyVersion: string
  riskProfile: null | string
  blockedReason: null | string
  failureReason: null | string
  metadata: null | Record<string, unknown>
  signedDownloadAvailable: boolean
  createdAt: string
  updatedAt: string
}
