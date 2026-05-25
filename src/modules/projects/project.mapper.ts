import type { ProjectRecord } from "../../prisma/prisma.service"
import { ProjectDto } from "./dto/project.dto"

export function mapProjectToDto(project: ProjectRecord): ProjectDto {
  return {
    createdAt: toIsoString(project.createdAt),
    createdByUserId: project.createdByUserId,
    description: project.description ?? null,
    id: project.id,
    name: project.name,
    organizationId: project.organizationId,
    policyVersion: project.policyVersion ?? null,
    riskProfile: project.riskProfile ?? null,
    slug: project.slug,
    updatedAt: toIsoString(project.updatedAt)
  }
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (!value) return undefined
  return value instanceof Date ? value.toISOString() : value
}
