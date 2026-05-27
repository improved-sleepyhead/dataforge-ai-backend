/**
 * Project workspace permission registry.
 *
 * Permission names follow PRD §9.2.1 "Project Workspace RBAC Model" and are the
 * single source of truth for role-aware checks across the backend control
 * plane. Controllers and services should reference these constants instead of
 * comparing roles directly.
 *
 * The registry is intentionally small in MVP. Per-dataset memberships and
 * fine-grained policy capabilities can extend it later without breaking the
 * existing role-permission matrix.
 */
export const ProjectWorkspacePermission = {
  ACTION_PLAN_EXECUTE_SAFE: "action_plan:execute_safe",
  ACTION_PLAN_PREVIEW: "action_plan:preview",
  ACTION_PLAN_REJECT: "action_plan:reject",
  APPROVAL_DECIDE_DATA_QUALITY: "approval:decide_data_quality",
  APPROVAL_DECIDE_PRIVACY_RISK: "approval:decide_privacy_risk",
  APPROVAL_REQUEST: "approval:request",
  ARTIFACT_READ_RESTRICTED: "artifact:read_restricted",
  AUDIT_READ_PROJECT: "audit:read_project",
  CAPABILITIES_SYNC: "capabilities:sync",
  DATASET_ANALYZE: "dataset:analyze",
  DATASET_CREATE: "dataset:create",
  DATASET_READ_SAFE_REPORT: "dataset:read_safe_report",
  DATASET_UPDATE: "dataset:update",
  DATASET_UPLOAD: "dataset:upload",
  DATASET_UPLOAD_COMPLETE: "dataset:upload_complete",
  EXPORT_CREATE: "export:create",
  EXPORT_DOWNLOAD: "export:download",
  PROJECT_MANAGE_MEMBERS: "project:manage_members",
  PROJECT_VIEW: "project:view",
  REVIEW_QUEUE_WORK_ASSIGNED: "review_queue:work_assigned",
  VERSION_PROMOTE: "version:promote",
  VERSION_REJECT: "version:reject",
  VERSION_SUPERSEDE: "version:supersede"
} as const

export type ProjectWorkspacePermissionName =
  (typeof ProjectWorkspacePermission)[keyof typeof ProjectWorkspacePermission]

/** Frozen list of every permission known to the registry. */
export const ALL_PROJECT_WORKSPACE_PERMISSIONS: readonly ProjectWorkspacePermissionName[] =
  Object.freeze(
    Object.values(ProjectWorkspacePermission)
  ) as readonly ProjectWorkspacePermissionName[]
