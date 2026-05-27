import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { PrismaService } from "../../prisma/prisma.service"
import { CreateProjectDto } from "./dto/create-project.dto"
import { ProjectDto } from "./dto/project.dto"
import { ProjectListQueryDto } from "./dto/project-list-query.dto"
import { UpdateProjectDto } from "./dto/update-project.dto"
import { ProjectWorkspacePermission } from "./policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "./policies/project-workspace-permission.service"
import { mapProjectToDto } from "./project.mapper"

const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"
const PROJECT_CREATED_EVENT = "PROJECT_CREATED"

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async create(
    dto: CreateProjectDto,
    currentUser: CurrentUserPayload
  ): Promise<ProjectDto> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId }
    })
    if (!organization) throw new NotFoundException("Organization not found")

    await this.ensureOrgMembership(dto.organizationId, currentUser)

    const project = await this.prisma.project.create({
      data: {
        createdByUserId: currentUser.id,
        description: dto.description ?? null,
        name: dto.name,
        organizationId: dto.organizationId,
        policyVersion: dto.policyVersion ?? DEFAULT_POLICY_VERSION,
        riskProfile: dto.riskProfile ?? DEFAULT_RISK_PROFILE,
        slug: dto.slug
      }
    })

    await this.prisma.membership.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        role: GlobalRole.ADMIN,
        userId: currentUser.id
      }
    })

    await this.prisma.auditEvent.create({
      data: {
        actorUserId: currentUser.id,
        entityId: project.id,
        entityType: "Project",
        eventType: PROJECT_CREATED_EVENT,
        metadata: {
          policyVersion: project.policyVersion ?? DEFAULT_POLICY_VERSION,
          riskProfile: project.riskProfile ?? DEFAULT_RISK_PROFILE,
          slug: project.slug
        },
        organizationId: project.organizationId,
        projectId: project.id,
        summary: `Project ${project.slug} created`
      }
    })

    return mapProjectToDto(project)
  }

  async listForUser(
    userId: string,
    query: ProjectListQueryDto = {}
  ): Promise<ProjectDto[]> {
    const limit = query.limit ?? 50
    const memberships = await this.prisma.membership.findMany({
      where: { userId }
    })
    const projectIds = memberships
      .map(membership => membership.projectId)
      .filter((projectId): projectId is string => Boolean(projectId))
    const organizationIds = memberships
      .filter(membership => membership.projectId === null)
      .map(membership => membership.organizationId)

    if (projectIds.length === 0 && organizationIds.length === 0) return []

    const projects = await this.prisma.project.findMany({
      cursor: query.cursor ? { id: query.cursor } : undefined,
      orderBy: { createdAt: "desc" },
      skip: query.cursor ? 1 : 0,
      take: limit,
      where: {
        OR: [
          ...(projectIds.length > 0 ? [{ id: { in: projectIds } }] : []),
          ...(organizationIds.length > 0
            ? [{ organizationId: { in: organizationIds } }]
            : [])
        ]
      }
    })

    return projects.map(mapProjectToDto)
  }

  async getById(
    id: string,
    currentUser: CurrentUserPayload
  ): Promise<ProjectDto> {
    const project = await this.prisma.project.findUnique({
      where: { id }
    })
    if (!project) throw new NotFoundException("Project not found")

    await this.ensureProjectPermission(
      id,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )

    return mapProjectToDto(project)
  }

  async update(
    id: string,
    dto: UpdateProjectDto,
    currentUser: CurrentUserPayload
  ): Promise<ProjectDto> {
    await this.ensureProjectPermission(
      id,
      currentUser,
      ProjectWorkspacePermission.PROJECT_MANAGE_MEMBERS
    )
    const project = await this.prisma.project.update({
      where: { id },
      data: {
        description: dto.description,
        name: dto.name,
        policyVersion: dto.policyVersion,
        riskProfile: dto.riskProfile
      }
    })

    return mapProjectToDto(project)
  }

  private async ensureOrgMembership(
    organizationId: string,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    const memberships = await this.prisma.membership.findMany({
      where: {
        organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    if (memberships.length === 0) throw new ForbiddenException("Forbidden")
  }

  private async ensureProjectPermission(
    projectId: string,
    currentUser: CurrentUserPayload,
    permission: Parameters<
      ProjectWorkspacePermissionService["hasPermission"]
    >[1]
  ): Promise<void> {
    const access =
      await this.projectWorkspacePermissions.getEffectiveAccessForProject(
        currentUser,
        projectId
      )
    if (!this.projectWorkspacePermissions.hasPermission(access, permission)) {
      throw new ForbiddenException("Forbidden")
    }
  }
}
