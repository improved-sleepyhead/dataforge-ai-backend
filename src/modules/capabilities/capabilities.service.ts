import { Injectable, Logger, NotFoundException } from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  CapabilitySnapshotRecord,
  CapabilitySnapshotWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ComputeClientService } from "../compute/compute-client.service"
import { ComputeServiceError } from "../compute/compute-errors"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { redactCapabilities } from "./capability-redaction"
import type { CapabilitySnapshotDto } from "./dto/capabilities-snapshot.dto"

const COMPUTE_SOURCE = "dataforgeai-ml-service"

interface CapabilitiesPrismaClient {
  capabilitySnapshot: {
    create(args: {
      data: CapabilitySnapshotWriteData
    }): Promise<CapabilitySnapshotRecord>
    findFirst(args: {
      orderBy?: Record<string, string>
      where: { projectId: null | string }
    }): Promise<CapabilitySnapshotRecord | null>
  }
  membership: {
    findMany(args: {
      where: {
        organizationId?: string
        projectId?: null | string
        userId: string
      }
    }): Promise<MembershipRecord[]>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

/**
 * CapabilitiesService caches the Python ML Service capability snapshot per
 * project (PRD section 4.3 / 5.3 / steering 10).
 *
 * `getLatestForProject` returns the most recent stored snapshot for the
 * project (or a clear empty state when no sync has run yet).
 *
 * `syncForProject` calls the private Python /internal/capabilities endpoint
 * through ComputeClientService, redacts the response, and persists a new
 * CapabilitySnapshot row. Compute failures map to the standard
 * ComputeServiceError codes (COMPUTE_SERVICE_UNAVAILABLE retryable /
 * COMPUTE_INVALID_RESPONSE non-retryable).
 *
 * Sync is gated by the `capabilities:sync` permission and the read endpoint
 * by `project:view` — outsiders receive 404 to avoid leaking project
 * existence.
 */
@Injectable()
export class CapabilitiesService {
  private readonly logger = new Logger(CapabilitiesService.name)

  constructor(
    private readonly computeClient: ComputeClientService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async getLatestForProject(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<CapabilitySnapshotDto | null> {
    const project = await this.assertProjectAccess(
      projectId,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )
    const snapshot = await this.db.capabilitySnapshot.findFirst({
      orderBy: { createdAt: "desc" },
      where: { projectId: project.id }
    })
    return snapshot ? mapSnapshotToDto(snapshot) : null
  }

  async syncForProject(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<CapabilitySnapshotDto> {
    const project = await this.assertProjectAccess(
      projectId,
      currentUser,
      ProjectWorkspacePermission.CAPABILITIES_SYNC
    )

    let payload: Record<string, unknown>
    let serviceVersion: null | string = null
    try {
      const response = await this.computeClient.capabilities()
      payload = response as unknown as Record<string, unknown>
      const candidateVersion = (response as unknown as Record<string, unknown>)
        .service_version
      if (typeof candidateVersion === "string") {
        serviceVersion = candidateVersion
      }
    } catch (error) {
      if (error instanceof ComputeServiceError) {
        this.logger.warn(
          `Capabilities sync for project ${project.id} failed with ${error.code}`
        )
      }
      throw error
    }

    const redacted = redactCapabilities(payload)
    const snapshot = await this.db.capabilitySnapshot.create({
      data: {
        capabilitiesJson: redacted,
        createdByUserId: currentUser.id,
        organizationId: project.organizationId,
        projectId: project.id,
        serviceVersion,
        source: COMPUTE_SOURCE
      }
    })
    return mapSnapshotToDto(snapshot)
  }

  private async assertProjectAccess(
    projectId: string,
    currentUser: CurrentUserPayload,
    permission: (typeof ProjectWorkspacePermission)[keyof typeof ProjectWorkspacePermission]
  ): Promise<ProjectRecord> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    const projectMemberships = await this.db.membership.findMany({
      where: { projectId: project.id, userId: currentUser.id }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    const access = this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      project.id
    )
    if (!this.projectWorkspacePermissions.hasPermission(access, permission)) {
      throw new NotFoundException("Project not found")
    }
    return project
  }

  private get db(): CapabilitiesPrismaClient {
    return this.prisma as unknown as CapabilitiesPrismaClient
  }
}

function mapSnapshotToDto(
  record: CapabilitySnapshotRecord
): CapabilitySnapshotDto {
  return {
    capabilities: record.capabilitiesJson ?? {},
    createdAt: toIsoString(record.createdAt),
    id: record.id,
    organizationId: record.organizationId ?? null,
    projectId: record.projectId ?? null,
    serviceVersion: record.serviceVersion ?? null,
    source: record.source
  }
}

function toIsoString(value: Date | string | undefined): string {
  if (!value) return ""
  return value instanceof Date ? value.toISOString() : value
}
