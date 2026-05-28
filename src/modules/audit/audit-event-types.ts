/**
 * Stable event type registry for the user-facing audit log (PRD §4.3 / §17).
 *
 * The frontend renders audit lists with the exact eventType string, so the
 * registry is a single source of truth for casing and naming. Every critical
 * platform action MUST use one of these constants when calling the
 * AuditService — string literals scattered across modules are how audit
 * coverage drifts in real codebases.
 */
export const AuditEventType = {
  PROJECT_CREATED: "PROJECT_CREATED",
  DATASET_CREATED: "DATASET_CREATED",
  UPLOAD_SESSION_CREATED: "UPLOAD_SESSION_CREATED",
  UPLOAD_SESSION_COMPLETED: "UPLOAD_SESSION_COMPLETED",
  RAW_VERSION_CREATED: "RAW_VERSION_CREATED",
  ANALYZE_JOB_STARTED: "ANALYZE_JOB_STARTED",
  COMPUTE_JOB_COMPLETED: "COMPUTE_JOB_COMPLETED",
  ACTION_PLAN_PREVIEWED: "ACTION_PLAN_PREVIEWED",
  APPROVAL_REQUESTED: "APPROVAL_REQUESTED",
  APPROVAL_DECISION_RECORDED: "APPROVAL_DECISION_RECORDED",
  ACTION_PLAN_EXECUTED: "ACTION_PLAN_EXECUTED",
  DATASET_VERSION_PROMOTED: "DATASET_VERSION_PROMOTED",
  DATASET_VERSION_REJECTED: "DATASET_VERSION_REJECTED",
  DATASET_VERSION_SUPERSEDED: "DATASET_VERSION_SUPERSEDED",
  EXPORT_PACKAGE_CREATED: "EXPORT_PACKAGE_CREATED",
  EXPORT_PACKAGE_DOWNLOAD_REQUESTED: "EXPORT_PACKAGE_DOWNLOAD_REQUESTED",
  SIGNED_URL_ISSUED: "SIGNED_URL_ISSUED"
} as const

export type AuditEventTypeName =
  (typeof AuditEventType)[keyof typeof AuditEventType]

/** Critical events the audit acceptance criteria require (PRD §17 / TASK-025). */
export const REQUIRED_AUDIT_EVENT_TYPES: readonly AuditEventTypeName[] =
  Object.freeze([
    AuditEventType.PROJECT_CREATED,
    AuditEventType.DATASET_CREATED,
    AuditEventType.UPLOAD_SESSION_CREATED,
    AuditEventType.RAW_VERSION_CREATED,
    AuditEventType.ANALYZE_JOB_STARTED,
    AuditEventType.COMPUTE_JOB_COMPLETED,
    AuditEventType.ACTION_PLAN_PREVIEWED,
    AuditEventType.APPROVAL_REQUESTED,
    AuditEventType.APPROVAL_DECISION_RECORDED,
    AuditEventType.ACTION_PLAN_EXECUTED,
    AuditEventType.DATASET_VERSION_PROMOTED,
    AuditEventType.EXPORT_PACKAGE_CREATED,
    AuditEventType.SIGNED_URL_ISSUED
  ])
