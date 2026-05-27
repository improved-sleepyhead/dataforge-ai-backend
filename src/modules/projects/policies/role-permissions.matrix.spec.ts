import { GlobalRole } from "src/common/constants/roles.constants"

import { ProjectWorkspacePermission } from "./permissions.constants"
import {
  effectivePermissionsForRoles,
  permissionsForRole
} from "./role-permissions.matrix"

describe("role-permissions matrix", () => {
  describe("permissionsForRole", () => {
    it("ML_ENGINEER gets dataset operator surface but not data-quality approval", () => {
      const permissions = permissionsForRole(GlobalRole.ML_ENGINEER)
      expect(permissions).toEqual(
        expect.arrayContaining([
          ProjectWorkspacePermission.DATASET_CREATE,
          ProjectWorkspacePermission.DATASET_UPLOAD,
          ProjectWorkspacePermission.DATASET_ANALYZE,
          ProjectWorkspacePermission.ACTION_PLAN_PREVIEW,
          ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
          ProjectWorkspacePermission.APPROVAL_REQUEST,
          ProjectWorkspacePermission.EXPORT_CREATE
        ])
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS
      )
    })

    it("DATA_STEWARD gets data-quality approval but not privacy-risk approval", () => {
      const permissions = permissionsForRole(GlobalRole.DATA_STEWARD)
      expect(permissions).toEqual(
        expect.arrayContaining([
          ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
          ProjectWorkspacePermission.VERSION_REJECT,
          ProjectWorkspacePermission.VERSION_SUPERSEDE
        ])
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    })

    it("RISK_OFFICER gets privacy-risk approval and restricted artifact access", () => {
      const permissions = permissionsForRole(GlobalRole.RISK_OFFICER)
      expect(permissions).toEqual(
        expect.arrayContaining([
          ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK,
          ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED,
          ProjectWorkspacePermission.PROJECT_VIEW
        ])
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.DATASET_CREATE
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.DATASET_ANALYZE
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY
      )
    })

    it("ADMIN gets project management plus full workflow but no privacy-risk approval shortcut", () => {
      const permissions = permissionsForRole(GlobalRole.ADMIN)
      expect(permissions).toEqual(
        expect.arrayContaining([
          ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS,
          ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
          ProjectWorkspacePermission.VERSION_PROMOTE,
          ProjectWorkspacePermission.EXPORT_CREATE,
          ProjectWorkspacePermission.AUDIT_READ_PROJECT
        ])
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    })

    it("ANNOTATOR is restricted to assigned review queue work", () => {
      const permissions = permissionsForRole(GlobalRole.ANNOTATOR)
      expect(permissions).toEqual([
        ProjectWorkspacePermission.PROJECT_VIEW,
        ProjectWorkspacePermission.REVIEW_QUEUE_WORK_ASSIGNED
      ])
    })

    it("VIEWER is read-only over safe summaries", () => {
      const permissions = permissionsForRole(GlobalRole.VIEWER)
      expect(permissions).toEqual([
        ProjectWorkspacePermission.PROJECT_VIEW,
        ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT
      ])
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.DATASET_CREATE
      )
    })

    it("returns an empty list for unknown roles", () => {
      expect(permissionsForRole("UNKNOWN_ROLE")).toEqual([])
      expect(permissionsForRole(undefined)).toEqual([])
    })

    it("never grants a privacy-risk approval to ML_ENGINEER alone", () => {
      const permissions = permissionsForRole(GlobalRole.ML_ENGINEER)
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    })

    it("returns frozen lists that cannot be mutated by callers", () => {
      const permissions = permissionsForRole(GlobalRole.ML_ENGINEER) as
        | string[]
        | readonly string[]

      expect(() => (permissions as string[]).push("project:elevated")).toThrow(
        TypeError
      )
    })
  })

  describe("effectivePermissionsForRoles", () => {
    it("returns the union of permissions for multi-role users", () => {
      const permissions = effectivePermissionsForRoles([
        GlobalRole.ML_ENGINEER,
        GlobalRole.DATA_STEWARD
      ])

      expect(permissions).toEqual(
        expect.arrayContaining([
          ProjectWorkspacePermission.DATASET_ANALYZE,
          ProjectWorkspacePermission.ACTION_PLAN_EXECUTE_SAFE,
          ProjectWorkspacePermission.APPROVAL_DECIDE_DATA_QUALITY,
          ProjectWorkspacePermission.VERSION_REJECT
        ])
      )
      expect(permissions).not.toContain(
        ProjectWorkspacePermission.APPROVAL_DECIDE_PRIVACY_RISK
      )
    })

    it("deduplicates overlapping permissions and returns sorted output", () => {
      const permissions = effectivePermissionsForRoles([
        GlobalRole.VIEWER,
        GlobalRole.VIEWER
      ])
      expect(permissions).toEqual([
        ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
        ProjectWorkspacePermission.PROJECT_VIEW
      ])
    })

    it("ignores unknown roles", () => {
      const permissions = effectivePermissionsForRoles([
        GlobalRole.VIEWER,
        "UNKNOWN_ROLE"
      ])
      expect(permissions).toEqual([
        ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT,
        ProjectWorkspacePermission.PROJECT_VIEW
      ])
    })

    it("returns an empty list when no roles are provided", () => {
      expect(effectivePermissionsForRoles([])).toEqual([])
    })
  })
})
