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
import { mapProjectToDto } from "./project.mapper"

const DEFAULT_RISK_PROFILE = "MVP_SAFE"
const DEFAULT_POLICY_VERSION = "mvp_safe_v1"
const PROJECT_CREATED_EVENT = "PROJECT_CREATED"

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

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
      where: {
        projectId: { not: null },
        userId
      }
    })
    const projectIds = memberships
      .map(membership => membership.projectId)
      .filter((projectId): projectId is string => Boolean(projectId))

    if (projectIds.length === 0) return []

    const projects = await this.prisma.project.findMany({
      cursor: query.cursor ? { id: query.cursor } : undefined,
      orderBy: { createdAt: "desc" },
      skip: query.cursor ? 1 : 0,
      take: limit,
      where: { id: { in: projectIds } }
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

    await this.ensureProjectMembership(id, currentUser)

    return mapProjectToDto(project)
  }

  async update(
    id: string,
    dto: UpdateProjectDto,
    currentUser: CurrentUserPayload
  ): Promise<ProjectDto> {
    await this.ensureProjectMembership(id, currentUser)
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
    if (currentUser.role === GlobalRole.ADMIN) return

    const memberships = await this.prisma.membership.findMany({
      where: {
        organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    if (memberships.length === 0) throw new ForbiddenException("Forbidden")
  }

  private async ensureProjectMembership(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    if (currentUser.role === GlobalRole.ADMIN) return

    const memberships = await this.prisma.membership.findMany({
      where: {
        projectId,
        userId: currentUser.id
      }
    })
    if (memberships.length === 0) throw new ForbiddenException("Forbidden")
  }
}
