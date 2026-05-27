import { GlobalRole } from "src/common/constants/roles.constants"

import {
  ProjectWorkspacePermission,
  type ProjectWorkspacePermissionName
} from "./permissions.constants"

/**
 * MVP role → permissions matrix derived from PRD §9.2.1 "MVP action matrix".
 *
 * Each role gets the minimum set required to fulfil its product responsibility.
 * Rules:
 *   - Hard blockers cannot be encoded as a permission. No role gets an
 *     "override hard blocker" capability.
 *   - ADMIN gets project management plus full workflow access. ADMIN does not
 *     get privacy-risk approval; that remains scoped to RISK_OFFICER unless
 *     policy explicitly delegates it. ADMIN can approve data-quality
 *     ActionPlans.
 *   - ML_ENGINEER and DATA_STEWARD share the dataset-operator surface but only
 *     DATA_STEWARD approves data-quality ActionPlans. ML_ENGINEER cannot
 *     self-approve own privacy-sensitive ActionPlans even when it has the
 *     project role.
 *   - RISK_OFFICER focuses on privacy and restricted artifacts; it cannot run
 *     analysis or create datasets.
 *   - ANNOTATOR works only on assigned review queue items.
 *   - VIEWER is read-only over safe summaries.
 */
const MATRIX: Readonly<
  Record<GlobalRole, readonly ProjectWorkspacePermissionName[]>
> = Object.freeze({
  [GlobalRole.ADMIN]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS,
    ProjectWorkspacePermission.DATASET_CREATE,
    ProjectWorkspacePermission.DATASET_UPDATE,
    ProjectWorkspacePermission.DATASET_UPLOAD,
    ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE,
    ProjectWorkspacePermission.DATASET_ANALYZE,
    ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
    ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED,
    ProjectWorkspacePermission.ACTION_PLAN_PREVIEW,
    ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
    ProjectWorkspacePermission.ACTION_PLAN_REJECT,
    ProjectWorkspacePermission.APPROVAL_REQUEST,
    ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
    ProjectWorkspacePermission.VERSION_PROMOTE,
    ProjectWorkspacePermission.VERSION_REJECT,
    ProjectWorkspacePermission.VERSION_SUPERSEDE,
    ProjectWorkspacePermission.EXPORT_CREATE,
    ProjectWorkspacePermission.EXPORT_DOWNLOAD,
    ProjectWorkspacePermission.CAPABILITIES_SYNC,
    ProjectWorkspacePermission.AUDIT_READ_PROJECT
  ]),
  [GlobalRole.ML_ENGINEER]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.DATASET_CREATE,
    ProjectWorkspacePermission.DATASET_UPDATE,
    ProjectWorkspacePermission.DATASET_UPLOAD,
    ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE,
    ProjectWorkspacePermission.DATASET_ANALYZE,
    ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
    ProjectWorkspacePermission.ACTION_PLAN_PREVIEW,
    ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
    ProjectWorkspacePermission.APPROVAL_REQUEST,
    ProjectWorkspacePermission.VERSION_PROMOTE,
    ProjectWorkspacePermission.EXPORT_CREATE,
    ProjectWorkspacePermission.EXPORT_DOWNLOAD,
    ProjectWorkspacePermission.CAPABILITIES_SYNC
  ]),
  [GlobalRole.DATA_STEWARD]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.DATASET_CREATE,
    ProjectWorkspacePermission.DATASET_UPDATE,
    ProjectWorkspacePermission.DATASET_UPLOAD,
    ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE,
    ProjectWorkspacePermission.DATASET_ANALYZE,
    ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
    ProjectWorkspacePermission.ACTION_PLAN_PREVIEW,
    ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
    ProjectWorkspacePermission.ACTION_PLAN_REJECT,
    ProjectWorkspacePermission.APPROVAL_REQUEST,
    ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
    ProjectWorkspacePermission.VERSION_PROMOTE,
    ProjectWorkspacePermission.VERSION_REJECT,
    ProjectWorkspacePermission.VERSION_SUPERSEDE,
    ProjectWorkspacePermission.EXPORT_CREATE,
    ProjectWorkspacePermission.EXPORT_DOWNLOAD,
    ProjectWorkspacePermission.REVIEW_QUEUE_WORK_ASSIGNED,
    ProjectWorkspacePermission.AUDIT_READ_PROJECT
  ]),
  [GlobalRole.RISK_OFFICER]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
    ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED,
    ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK,
    ProjectWorkspacePermission.ACTION_PLAN_REJECT,
    ProjectWorkspacePermission.EXPORT_DOWNLOAD,
    ProjectWorkspacePermission.REVIEW_QUEUE_WORK_ASSIGNED,
    ProjectWorkspacePermission.AUDIT_READ_PROJECT
  ]),
  [GlobalRole.ANNOTATOR]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.REVIEW_QUEUE_WORK_ASSIGNED
  ]),
  [GlobalRole.VIEWER]: Object.freeze([
    ProjectWorkspacePermission.PROJECT_VIEW,
    ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT
  ])
})

/**
 * Returns the immutable list of permissions granted by a single role. Unknown
 * roles return an empty list — backend deny-by-default is preserved.
 */
export function permissionsForRole(
  role: GlobalRole | string | undefined
): readonly ProjectWorkspacePermissionName[] {
  if (!role) return []
  const normalized = role as GlobalRole
  return MATRIX[normalized] ?? []
}

/**
 * Computes effective permissions as a union of permissions granted by each
 * role. The result is sorted alphabetically for stable output suitable for
 * tests, audit metadata and API responses.
 */
export function effectivePermissionsForRoles(
  roles: Iterable<GlobalRole | string>
): readonly ProjectWorkspacePermissionName[] {
  const collected = new Set<ProjectWorkspacePermissionName>()
  for (const role of roles) {
    for (const permission of permissionsForRole(role)) {
      collected.add(permission)
    }
  }
  return Object.freeze([...collected].sort((a, b) => a.localeCompare(b)))
}
