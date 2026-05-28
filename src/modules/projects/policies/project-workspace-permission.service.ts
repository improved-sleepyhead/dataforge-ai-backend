import { Injectable, NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  MembershipRecord,
  ProjectRecord
} from "../../../prisma/prisma.service"
import { PrismaService } from "../../../prisma/prisma.service"
import {
  ProjectWorkspacePermission,
  type ProjectWorkspacePermissionName
} from "./permissions.constants"
import { effectivePermissionsForRoles } from "./role-permissions.matrix"

interface ProjectPermissionPrismaClient {
  membership: {
    findMany(args: {
      where: {
        OR?: { projectId: null | string }[]
        organizationId?: string
        projectId?: null | { in: (null | string)[] } | string
        userId: string
      }
    }): Promise<MembershipRecord[]>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<null | ProjectRecord>
  }
}

export interface ProjectWorkspaceContext {
  organizationId: string
  projectId: string
}

export interface EffectiveAccess {
  /** Whether the user has any membership granting access to the project. */
  hasProjectAccess: boolean
  /** Sorted, deduplicated list of effective permissions inside the project. */
  permissions: readonly ProjectWorkspacePermissionName[]
  /** Sorted, deduplicated set of project-scoped roles for the user. */
  roles: readonly GlobalRole[]
}

/**
 * ProjectWorkspacePermissionService computes effective project-scoped roles
 * and permissions for a user, following PRD §1.2.1 and §9.2.1.
 *
 * Effective roles include:
 *   - direct project memberships for the project;
 *   - organization-level memberships in the project's organization (these
 *     apply across every project of that organization).
 *
 * Multiple roles unite into a single effective permission set. Deny-by-default
 * is preserved: missing memberships return empty roles and permissions, and
 * unknown roles contribute nothing.
 *
 * Hard policy blockers are NOT modeled here. Workflow-specific gates such as
 * DatasetVersion state, ActionPlan status or approval policy are checked by
 * dedicated workflow services that consume this output.
 */
@Injectable()
export class ProjectWorkspacePermissionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns effective access for the given user inside the project.
   *
   * Throws NotFoundException if the project does not exist. Membership
   * resolution combines organization-level (projectId IS NULL) and
   * project-level memberships.
   */
  async getEffectiveAccess(
    user: CurrentUserPayload,
    context: ProjectWorkspaceContext
  ): Promise<EffectiveAccess> {
    const project = await this.db.project.findUnique({
      where: { id: context.projectId }
    })
    if (!project) {
      throw new NotFoundException("Project not found")
    }
    if (project.organizationId !== context.organizationId) {
      // Project belongs to a different organization than the caller stated.
      // Treat as not-found to avoid leaking cross-organization existence.
      throw new NotFoundException("Project not found")
    }

    const memberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        OR: [{ projectId: null }, { projectId: project.id }],
        userId: user.id
      }
    })

    const roles = collectProjectScopedRoles(memberships, project.id)
    return {
      hasProjectAccess: memberships.length > 0,
      permissions: effectivePermissionsForRoles(roles),
      roles
    }
  }

  /**
   * Convenience helper that resolves the project's organization automatically.
   */
  async getEffectiveAccessForProject(
    user: CurrentUserPayload,
    projectId: string
  ): Promise<EffectiveAccess> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    return this.getEffectiveAccess(user, {
      organizationId: project.organizationId,
      projectId
    })
  }

  /**
   * Pure helper that derives effective access from already-loaded memberships.
   * Useful for batched workflow checks (DatasetWorkflowPermissionService) so
   * we do not query Prisma twice for the same user/project.
   */
  computeEffectiveAccess(
    memberships: readonly MembershipRecord[],
    projectId: string
  ): EffectiveAccess {
    const scoped = memberships.filter(
      membership =>
        membership.projectId === null || membership.projectId === projectId
    )
    const roles = collectProjectScopedRoles(scoped, projectId)
    return {
      hasProjectAccess: scoped.length > 0,
      permissions: effectivePermissionsForRoles(roles),
      roles
    }
  }

  /** Returns true when effective access contains the requested permission. */
  hasPermission(
    access: EffectiveAccess,
    permission: ProjectWorkspacePermissionName
  ): boolean {
    return access.permissions.includes(permission)
  }

  /** Convenience: every permission name registered for this MVP. */
  static readonly Permission = ProjectWorkspacePermission

  private get db(): ProjectPermissionPrismaClient {
    return this.prisma as unknown as ProjectPermissionPrismaClient
  }
}

function collectProjectScopedRoles(
  memberships: readonly MembershipRecord[],
  projectId: string
): readonly GlobalRole[] {
  const roles = new Set<GlobalRole>()
  for (const membership of memberships) {
    if (
      membership.projectId !== null &&
      membership.projectId !== undefined &&
      membership.projectId !== projectId
    ) {
      // Skip memberships from sibling projects.
      continue
    }
    if (isKnownRole(membership.role)) {
      roles.add(membership.role)
    }
  }
  return Object.freeze([...roles].sort())
}

function isKnownRole(value: string): value is GlobalRole {
  return (Object.values(GlobalRole) as readonly string[]).includes(value)
}
