import { Injectable, NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { PrismaService } from "../../prisma/prisma.service"
import { CreateOrganizationDto } from "./dto/create-organization.dto"
import { OrganizationDto } from "./dto/organization.dto"
import { UpdateOrganizationDto } from "./dto/update-organization.dto"
import { mapOrganizationToDto } from "./organization.mapper"

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    dto: CreateOrganizationDto,
    currentUserId: string
  ): Promise<OrganizationDto> {
    const organization = await this.prisma.organization.create({
      data: {
        name: dto.name,
        slug: dto.slug
      }
    })

    await this.prisma.membership.create({
      data: {
        organizationId: organization.id,
        projectId: null,
        role: GlobalRole.ADMIN,
        userId: currentUserId
      }
    })

    return mapOrganizationToDto(organization)
  }

  async listForUser(userId: string): Promise<OrganizationDto[]> {
    const memberships = await this.prisma.membership.findMany({
      where: {
        projectId: null,
        userId
      }
    })
    const organizationIds = memberships.map(
      membership => membership.organizationId
    )

    if (organizationIds.length === 0) return []

    const organizations = await this.prisma.organization.findMany({
      orderBy: { createdAt: "desc" },
      where: { id: { in: organizationIds } }
    })

    return organizations.map(mapOrganizationToDto)
  }

  async getById(id: string): Promise<OrganizationDto> {
    const organization = await this.prisma.organization.findUnique({
      where: { id }
    })
    if (!organization) throw new NotFoundException("Organization not found")

    return mapOrganizationToDto(organization)
  }

  async update(
    id: string,
    dto: UpdateOrganizationDto
  ): Promise<OrganizationDto> {
    await this.getById(id)
    const organization = await this.prisma.organization.update({
      where: { id },
      data: {
        name: dto.name
      }
    })

    return mapOrganizationToDto(organization)
  }
}
