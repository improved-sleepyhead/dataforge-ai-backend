/**
 * Stable API error codes (PRD §5.2 / steering 04 / §13).
 *
 * The list is intentionally explicit: every backend error response uses one
 * of these strings as `error.code` so the frontend can render deterministic
 * messages and the analytics/audit pipeline can filter without parsing
 * free-text. New codes MUST be added here before they are emitted by a
 * service - this keeps the registry the single source of truth.
 */
export const ERROR_CODES = [
  // Generic HTTP-shaped codes
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "CONFLICT",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
  "TOO_MANY_REQUESTS",
  // Upload / artifact / object storage
  "UPLOAD_SESSION_EXPIRED",
  "CHECKSUM_MISMATCH",
  "FAILED_CHECKSUM",
  "ARTIFACT_OUT_OF_SCOPE",
  "ARTIFACT_KIND_NOT_ALLOWED",
  "SIGNED_URL_NOT_ALLOWED",
  // Dataset version lifecycle
  "DATASET_VERSION_STATE_CONFLICT",
  "DATASET_VERSION_NOT_ANALYZABLE",
  // Jobs / compute
  "JOB_ALREADY_RUNNING",
  "JOB_TERMINAL",
  "JOB_STATE_CONFLICT",
  "COMPUTE_SERVICE_UNAVAILABLE",
  "COMPUTE_JOB_FAILED",
  "COMPUTE_INVALID_RESPONSE",
  // Action plan / approval
  "ACTION_PLAN_REQUIRES_APPROVAL",
  "ACTION_PLAN_STATE_CONFLICT",
  "ACTION_PLAN_TERMINAL",
  "APPROVAL_REQUIRED_ROLE_MISSING",
  "APPROVAL_REQUEST_FORBIDDEN",
  "APPROVAL_SELF_DECISION_FORBIDDEN",
  "APPROVAL_REQUEST_TERMINAL",
  "APPROVAL_REQUEST_STATE_CONFLICT",
  // Method / policy
  "METHOD_NOT_ALLOWED",
  "RECOMMENDATION_BLOCKED",
  "DECISION_REPORT_REQUIRED",
  "POLICY_BLOCKED",
  // Workflow gates
  "ACTION_PLAN_NOT_APPROVED",
  "ACTION_PLAN_NOT_EXECUTABLE",
  "APPROVAL_NOT_PENDING",
  "APPROVER_ROLE_MISSING",
  "CONFIG_HASH_INVALIDATED",
  "DATASET_VERSION_INVALID_STATE",
  "EXPORT_NOT_ELIGIBLE",
  "HARD_BLOCKER_PRESENT",
  "PROMOTION_NOT_ELIGIBLE",
  // Export
  "EXPORT_BLOCKED",
  "EXPORT_FORMAT_NOT_ALLOWED",
  "EXPORT_NOT_READY",
  "EXPORT_DOWNLOAD_FORBIDDEN",
  "EXPORT_PACKAGE_TERMINAL",
  "EXPORT_PACKAGE_STATE_CONFLICT"
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

const ERROR_CODE_SET: ReadonlySet<string> = new Set(ERROR_CODES)

/** Returns true when `code` is a registered, stable error code. */
export function isKnownErrorCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && ERROR_CODE_SET.has(code)
}
