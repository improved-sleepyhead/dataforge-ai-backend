/**
 * Public DTO for CapabilitySnapshot (PRD section 4.3 / 5.3).
 *
 * Response is intentionally narrow: id, scope, source, serviceVersion,
 * createdAt, plus the redacted capabilities JSON. The frontend uses this
 * snapshot to render which actions are available; readiness levels are part
 * of the JSON payload but not parsed by the backend.
 */
export interface CapabilitySnapshotDto {
  id: string
  organizationId: null | string
  projectId: null | string
  source: string
  serviceVersion: null | string
  createdAt: string
  capabilities: Record<string, unknown>
}
