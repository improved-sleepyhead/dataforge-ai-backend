/**
 * Public DTO returned for AuditEvent (PRD §4.3 / §5).
 *
 * The dto echoes the audit row but never exposes raw signed URLs or raw
 * artifact bodies — `metadata` returns the redacted record produced by
 * AuditService. `actorUserId` may be null for system-actor events
 * (status-bridge ingests, scheduled jobs).
 */
export interface AuditEventDto {
  id: string
  organizationId: string
  projectId: null | string
  actorUserId: null | string
  eventType: string
  entityType: string
  entityId: string
  summary: string
  metadata: null | Record<string, unknown>
  createdAt: string
}
