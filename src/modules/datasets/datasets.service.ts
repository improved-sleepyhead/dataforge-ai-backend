import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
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
      where: { projectId: string; userId: string }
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
    private readonly datasetVersionPolicy: DatasetVersionPolicyService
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

    await this.ensureProjectMembership(projectId, currentUser)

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
    await this.ensureProjectExists(projectId)
    await this.ensureProjectMembership(projectId, currentUser)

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

    await this.ensureProjectMembership(dataset.projectId, currentUser)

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

    await this.ensureProjectMembership(dataset.projectId, currentUser)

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

  private async ensureProjectExists(projectId: string): Promise<void> {
    const project = await this.db.project.findUnique({
      where: { id: projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
  }

  private async ensureProjectMembership(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    if (currentUser.role === GlobalRole.ADMIN) return

    const memberships = await this.db.membership.findMany({
      where: {
        projectId,
        userId: currentUser.id
      }
    })
    if (memberships.length === 0) throw new ForbiddenException("Forbidden")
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
