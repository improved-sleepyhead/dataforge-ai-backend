import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"
import type {
  DatasetRecord,
  DatasetVersionRecord,
  DatasetVersionWriteData,
  DatasetWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import { mapDatasetToDto, mapDatasetVersionToDto } from "./dataset.mapper"
import { CreateDatasetDto } from "./dto/create-dataset.dto"
import { DatasetVersionDto } from "./dto/dataset-version.dto"
import { DatasetDto } from "./dto/dataset.dto"
import { DatasetVersionPolicyService } from "./policies/dataset-version-policy.service"

const DATASET_CREATED_EVENT = "DATASET_CREATED"

interface DatasetsPrismaClient {
  auditEvent: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>
  }
  dataset: {
    create(args: { data: DatasetWriteData }): Promise<DatasetRecord>
    findMany(args: {
      orderBy?: Record<string, string>
      where: { projectId: string }
    }): Promise<DatasetRecord[]>
    findUnique(args: { where: { id: string } }): Promise<DatasetRecord | null>
  }
  datasetVersion: {
    create(args: {
      data: DatasetVersionWriteData
    }): Promise<DatasetVersionRecord>
    findMany(args: {
      orderBy?: Record<string, string>
      where: { datasetId: string }
    }): Promise<DatasetVersionRecord[]>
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

@Injectable()
export class DatasetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly datasetVersionPolicy: DatasetVersionPolicyService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async create(
    projectId: string,
    dto: CreateDatasetDto,
    currentUser: CurrentUserPayload
  ): Promise<DatasetDto> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

    await this.ensureProjectPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.DATASET_CREATE
    )

    const dataset = await this.db.dataset.create({
      data: {
        createdByUserId: currentUser.id,
        description: dto.description ?? null,
        domain: dto.domain ?? null,
        modalities: dto.modalities,
        name: dto.name,
        primaryTaskType: dto.primaryTaskType,
        projectId,
        riskProfile: dto.riskProfile ?? project.riskProfile ?? null,
        slug: dto.slug ?? slugify(dto.name),
        targetLabel: dto.targetLabel ?? null
      }
    })

    await this.db.auditEvent.create({
      data: {
        actorUserId: currentUser.id,
        entityId: dataset.id,
        entityType: "Dataset",
        eventType: DATASET_CREATED_EVENT,
        metadata: {
          domain: dataset.domain ?? null,
          modalities: dataset.modalities,
          primaryTaskType: dataset.primaryTaskType,
          riskProfile: dataset.riskProfile ?? null,
          slug: dataset.slug
        },
        organizationId: project.organizationId,
        projectId,
        summary: `Dataset ${dataset.slug} created`
      }
    })

    return mapDatasetToDto(dataset)
  }

  async listForProject(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<DatasetDto[]> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    await this.ensureProjectPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )

    const datasets = await this.db.dataset.findMany({
      orderBy: { createdAt: "desc" },
      where: { projectId }
    })

    return datasets.map(mapDatasetToDto)
  }

  async getById(
    datasetId: string,
    currentUser: CurrentUserPayload
  ): Promise<DatasetDto> {
    const dataset = await this.db.dataset.findUnique({
      where: { id: datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")

    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    await this.ensureProjectPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )

    return mapDatasetToDto(dataset)
  }

  async listVersions(
    datasetId: string,
    currentUser: CurrentUserPayload
  ): Promise<DatasetVersionDto[]> {
    const dataset = await this.db.dataset.findUnique({
      where: { id: datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")

    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    await this.ensureProjectPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.PROJECT_VIEW
    )

    const versions = await this.db.datasetVersion.findMany({
      orderBy: { createdAt: "desc" },
      where: { datasetId }
    })

    return versions.map(mapDatasetVersionToDto)
  }

  async createInitialVersion(params: {
    createdByUserId: string
    datasetId: string
    state: DatasetVersionState
    versionName: string
  }): Promise<DatasetVersionDto> {
    this.datasetVersionPolicy.assertCanCreateInitial(params.state)

    const version = await this.db.datasetVersion.create({
      data: {
        createdByUserId: params.createdByUserId,
        datasetId: params.datasetId,
        state: params.state,
        versionName: params.versionName
      }
    })

    return mapDatasetVersionToDto(version)
  }

  private async ensureProjectPermission(
    project: ProjectRecord,
    currentUser: CurrentUserPayload,
    permission: Parameters<
      ProjectWorkspacePermissionService["hasPermission"]
    >[1]
  ): Promise<void> {
    const memberships = await this.db.membership.findMany({
      where: {
        projectId: project.id,
        userId: currentUser.id
      }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    const access = this.projectWorkspacePermissions.computeEffectiveAccess(
      [...memberships, ...orgMemberships],
      project.id
    )
    if (!this.projectWorkspacePermissions.hasPermission(access, permission)) {
      throw new ForbiddenException("Forbidden")
    }
  }

  private get db(): DatasetsPrismaClient {
    return this.prisma as unknown as DatasetsPrismaClient
  }
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

  return slug || "dataset"
}
