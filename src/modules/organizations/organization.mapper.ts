import type { OrganizationRecord } from "../../prisma/prisma.service"
import { OrganizationDto } from "./dto/organization.dto"

export function mapOrganizationToDto(
  organization: OrganizationRecord
): OrganizationDto {
  return {
    createdAt: toIsoString(organization.createdAt),
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    updatedAt: toIsoString(organization.updatedAt)
  }
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (!value) return undefined
  return value instanceof Date ? value.toISOString() : value
}
