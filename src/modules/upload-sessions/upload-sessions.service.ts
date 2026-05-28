import { randomUUID } from "node:crypto"

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  AuditEventWriteData,
  DatasetRecord,
  DatasetVersionRecord,
  DatasetVersionWriteData,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import {
  ArtifactScopeError,
  ArtifactScopeValidator
} from "../artifacts/artifact-scope.validator"
import { ObjectStorageService } from "../artifacts/object-storage.service"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { CompleteUploadSessionDto } from "./dto/complete-upload-session.dto"
import { CreateUploadSessionDto } from "./dto/create-upload-session.dto"
import type {
  CompleteUploadSessionResponseDto,
  CreateUploadSessionResponseDto,
  UploadSessionDto,
  UploadSessionStatusDto
} from "./dto/upload-session.dto"

const UPLOAD_SESSION_DEFAULT_TTL_SECONDS = 900
const RAW_ARCHIVE_KIND = "RAW_ARCHIVE"
const RAW_ARTIFACT_VISIBILITY = "PUBLIC_WITHIN_PROJECT"
const UPLOAD_SESSION_CREATED_EVENT = "UPLOAD_SESSION_CREATED"
const UPLOAD_SESSION_COMPLETED_EVENT = "UPLOAD_SESSION_COMPLETED"
const RAW_VERSION_CREATED_EVENT = "RAW_VERSION_CREATED"
const RAW_VERSION_CREATE_MAX_ATTEMPTS = 3

interface UploadSessionRecordLike {
  clientSha256: null | string
  completedArtifactId: null | string
  completedAt: Date | null | string
  createdAt: Date | string
  datasetId: string
  expectedContentType: null | string
  expectedSizeBytes: bigint | null | number | string
  expiresAt: Date | string
  failureReason: null | string
  id: string
  requestedByUserId: string
  status: string
  targetBucket: string
  targetObjectKey: string
  updatedAt: Date | string
}

interface ArtifactWriteData extends Record<string, unknown> {
  bucket: string
  contentType: null | string
  datasetId: string
  datasetVersionId: null | string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  objectKey: string
  organizationId: string
  platformJobId: null | string
  projectId: string
  schemaVersion: null | string
  sha256: null | string
  sizeBytes: bigint | null
  uri: string
  visibility: string
}

interface ArtifactRecordLike extends ArtifactWriteData {
  id: string
}

interface UploadSessionsPrismaClient {
  $transaction<T>(
    fn: (tx: UploadSessionsPrismaClient) => Promise<T>
  ): Promise<T>
  artifact: {
    create(args: { data: ArtifactWriteData }): Promise<ArtifactRecordLike>
    findUnique(args: {
      where: { bucket_objectKey: { bucket: string; objectKey: string } }
    }): Promise<ArtifactRecordLike | null>
  }
  auditEvent: {
    create(args: { data: AuditEventWriteData }): Promise<unknown>
  }
  dataset: {
    findUnique(args: { where: { id: string } }): Promise<DatasetRecord | null>
  }
  datasetVersion: {
    create(args: {
      data: DatasetVersionWriteData
    }): Promise<DatasetVersionRecord>
    findFirst(args: {
      orderBy?: Record<string, string>
      where: { datasetId: string }
    }): Promise<DatasetVersionRecord | null>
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
  uploadSession: {
    create(args: {
      data: {
        clientSha256?: null | string
        datasetId: string
        expectedContentType?: null | string
        expectedSizeBytes?: bigint | null | number
        expiresAt: Date | string
        id?: string
        requestedByUserId: string
        status?: string
        targetBucket: string
        targetObjectKey: string
      }
    }): Promise<UploadSessionRecordLike>
    findUnique(args: {
      where: { id: string }
    }): Promise<UploadSessionRecordLike | null>
    update(args: {
      data: Partial<UploadSessionRecordLike> & Record<string, unknown>
      where: { id: string }
    }): Promise<UploadSessionRecordLike>
  }
}

/**
 * UploadSessionsService implements the direct-to-object-storage upload flow
 * described in PRD §3.2/§5.5.
 *
 * Backend never touches the raw file body: we only mint a scoped object key,
 * issue a short-lived signed PUT URL, and on `complete` register an immutable
 * Artifact (`kind=RAW_ARCHIVE`) plus an immutable RAW DatasetVersion. Repeat
 * complete is idempotent if and only if the payload (objectKey, sha256,
 * sizeBytes) matches the previous completion.
 */
@Injectable()
export class UploadSessionsService {
  constructor(
    private readonly artifactScopeValidator: ArtifactScopeValidator,
    private readonly configService: ConfigService,
    private readonly objectStorageService: ObjectStorageService,
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService
  ) {}

  async create(
    datasetId: string,
    dto: CreateUploadSessionDto,
    currentUser: CurrentUserPayload
  ): Promise<CreateUploadSessionResponseDto> {
    const { dataset, project } = await this.loadDatasetAndProject(datasetId)
    await this.assertPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.DATASET_UPLOAD
    )

    const bucket = this.objectStorageService.getDefaultBucket()
    const ttlSeconds = this.resolveSignedUrlTtlSeconds()
    const sessionId = generateUploadSessionId()
    const targetObjectKey = this.buildTargetObjectKey({
      bucket,
      dataset,
      project,
      sessionId,
      filename: dto.filename
    })

    const expiresAt = new Date(Date.now() + ttlSeconds * 1000)
    const session = await this.db.uploadSession.create({
      data: {
        clientSha256: dto.clientSha256 ?? null,
        datasetId: dataset.id,
        expectedContentType: dto.expectedContentType ?? null,
        expectedSizeBytes:
          dto.expectedSizeBytes !== undefined
            ? BigInt(dto.expectedSizeBytes)
            : null,
        expiresAt,
        id: sessionId,
        requestedByUserId: currentUser.id,
        status: "CREATED",
        targetBucket: bucket,
        targetObjectKey
      }
    })

    const upload = await this.objectStorageService.getSignedUploadUrl({
      bucket,
      expectedContentType: dto.expectedContentType,
      expectedSizeBytes:
        dto.expectedSizeBytes !== undefined
          ? BigInt(dto.expectedSizeBytes)
          : undefined,
      expiresInSeconds: ttlSeconds,
      objectKey: targetObjectKey
    })

    await this.recordAudit({
      actorUserId: currentUser.id,
      entityId: session.id,
      entityType: "UploadSession",
      eventType: UPLOAD_SESSION_CREATED_EVENT,
      organizationId: project.organizationId,
      projectId: project.id,
      summary: `Upload session ${session.id} created`,
      metadata: {
        bucket,
        datasetId: dataset.id,
        expiresAt: upload.expiresAtIso,
        sessionId: session.id
      }
    })

    return {
      datasetId: dataset.id,
      expiresAt: upload.expiresAtIso,
      method: "PUT",
      status: session.status as UploadSessionStatusDto,
      target: { bucket, objectKey: targetObjectKey },
      uploadSessionId: session.id,
      uploadUrl: upload.url
    }
  }

  async getById(
    uploadSessionId: string,
    currentUser: CurrentUserPayload
  ): Promise<UploadSessionDto> {
    const session = await this.db.uploadSession.findUnique({
      where: { id: uploadSessionId }
    })
    if (!session) throw new NotFoundException("Upload session not found")

    const { project } = await this.loadDatasetAndProject(session.datasetId)
    await this.assertPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.DATASET_UPLOAD
    )

    return mapUploadSessionToDto(session)
  }

  async complete(
    uploadSessionId: string,
    dto: CompleteUploadSessionDto,
    currentUser: CurrentUserPayload
  ): Promise<CompleteUploadSessionResponseDto> {
    const session = await this.db.uploadSession.findUnique({
      where: { id: uploadSessionId }
    })
    if (!session) throw new NotFoundException("Upload session not found")

    const { dataset, project } = await this.loadDatasetAndProject(
      session.datasetId
    )
    await this.assertPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE
    )

    if (dto.uploadedObjectKey !== session.targetObjectKey) {
      throw new BadRequestException({
        code: "ARTIFACT_OUT_OF_SCOPE",
        message: "Uploaded object key does not match session target."
      })
    }

    try {
      this.artifactScopeValidator.validate(
        { bucket: session.targetBucket, objectKey: dto.uploadedObjectKey },
        {
          datasetId: dataset.id,
          expectedBucket: session.targetBucket,
          organizationId: project.organizationId,
          projectId: project.id,
          uploadSessionId: session.id
        }
      )
    } catch (error) {
      if (error instanceof ArtifactScopeError) {
        throw new BadRequestException({
          code: "ARTIFACT_OUT_OF_SCOPE",
          details: error.details,
          message: error.message
        })
      }
      throw error
    }

    if (session.status === "COMPLETED") {
      return this.handleIdempotentComplete(session, dto, dataset)
    }
    if (
      session.status === "EXPIRED" ||
      session.status === "FAILED" ||
      session.status === "FAILED_CHECKSUM"
    ) {
      throw new ConflictException({
        code: "UPLOAD_SESSION_EXPIRED",
        message: `Upload session is in terminal status ${session.status}.`
      })
    }
    const expiresAt = toDate(session.expiresAt)
    if (expiresAt.getTime() <= Date.now()) {
      await this.db.uploadSession.update({
        data: { status: "EXPIRED" },
        where: { id: session.id }
      })
      throw new ConflictException({
        code: "UPLOAD_SESSION_EXPIRED",
        message: "Upload session has expired."
      })
    }

    if (
      session.clientSha256 &&
      dto.clientSha256 &&
      session.clientSha256 !== dto.clientSha256
    ) {
      await this.markFailedChecksum(session.id, project, dataset, currentUser)
      throw new ConflictException({
        code: "CHECKSUM_MISMATCH",
        message: "Reported checksum does not match the session checksum."
      })
    }

    return this.materializeRawArtifactAndVersion({
      currentUser,
      dataset,
      dto,
      project,
      session
    })
  }

  async abort(
    uploadSessionId: string,
    currentUser: CurrentUserPayload
  ): Promise<UploadSessionDto> {
    const session = await this.db.uploadSession.findUnique({
      where: { id: uploadSessionId }
    })
    if (!session) throw new NotFoundException("Upload session not found")

    const { project } = await this.loadDatasetAndProject(session.datasetId)
    await this.assertPermission(
      project,
      currentUser,
      ProjectWorkspacePermission.DATASET_UPLOAD_COMPLETE
    )

    if (session.status === "COMPLETED") {
      throw new ConflictException({
        code: "CONFLICT",
        message: "Completed upload sessions cannot be aborted."
      })
    }

    const updated = await this.db.uploadSession.update({
      data: { failureReason: "Aborted by user", status: "FAILED" },
      where: { id: session.id }
    })
    return mapUploadSessionToDto(updated)
  }

  private async loadDatasetAndProject(
    datasetId: string
  ): Promise<{ dataset: DatasetRecord; project: ProjectRecord }> {
    const dataset = await this.db.dataset.findUnique({
      where: { id: datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")

    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")
    return { dataset, project }
  }

  private async assertPermission(
    project: ProjectRecord,
    currentUser: CurrentUserPayload,
    permission: Parameters<
      ProjectWorkspacePermissionService["hasPermission"]
    >[1]
  ): Promise<void> {
    const memberships = await this.db.membership.findMany({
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
      [...memberships, ...orgMemberships],
      project.id
    )
    if (!this.projectWorkspacePermissions.hasPermission(access, permission)) {
      throw new ForbiddenException({
        code: "FORBIDDEN",
        message: "User does not have the required upload permission."
      })
    }
  }

  private async materializeRawArtifactAndVersion(input: {
    currentUser: CurrentUserPayload
    dataset: DatasetRecord
    dto: CompleteUploadSessionDto
    project: ProjectRecord
    session: UploadSessionRecordLike
  }): Promise<CompleteUploadSessionResponseDto> {
    const { currentUser, dataset, dto, project, session } = input

    return this.materializeRawArtifactAndVersionWithRetry({
      currentUser,
      dataset,
      dto,
      project,
      session
    })
  }

  private async materializeRawArtifactAndVersionWithRetry(input: {
    currentUser: CurrentUserPayload
    dataset: DatasetRecord
    dto: CompleteUploadSessionDto
    project: ProjectRecord
    session: UploadSessionRecordLike
  }): Promise<CompleteUploadSessionResponseDto> {
    let lastError: unknown
    for (
      let attempt = 1;
      attempt <= RAW_VERSION_CREATE_MAX_ATTEMPTS;
      attempt += 1
    ) {
      try {
        return await this.materializeRawArtifactAndVersionOnce(input)
      } catch (error) {
        if (!isUniqueVersionNameConflict(error)) throw error
        lastError = error
      }
    }
    throw lastError
  }

  private async materializeRawArtifactAndVersionOnce(input: {
    currentUser: CurrentUserPayload
    dataset: DatasetRecord
    dto: CompleteUploadSessionDto
    project: ProjectRecord
    session: UploadSessionRecordLike
  }): Promise<CompleteUploadSessionResponseDto> {
    const { currentUser, dataset, dto, project, session } = input

    return this.db.$transaction(async tx => {
      const versionName = await this.allocateRawVersionName(tx, dataset.id)
      const version = await tx.datasetVersion.create({
        data: {
          createdByUserId: currentUser.id,
          datasetId: dataset.id,
          state: DatasetVersionState.RAW,
          versionName
        }
      })

      const uri = `s3://${session.targetBucket}/${session.targetObjectKey}`
      const artifact = await tx.artifact.create({
        data: {
          bucket: session.targetBucket,
          contentType: dto.contentType ?? session.expectedContentType ?? null,
          datasetId: dataset.id,
          datasetVersionId: version.id,
          isImmutable: true,
          kind: RAW_ARCHIVE_KIND,
          metadata: null,
          objectKey: session.targetObjectKey,
          organizationId: project.organizationId,
          platformJobId: null,
          projectId: project.id,
          schemaVersion: null,
          sha256: dto.clientSha256 ?? session.clientSha256 ?? null,
          sizeBytes: BigInt(dto.sizeBytes),
          uri,
          visibility: RAW_ARTIFACT_VISIBILITY
        }
      })

      const updatedSession = await tx.uploadSession.update({
        data: {
          completedArtifactId: artifact.id,
          completedAt: new Date(),
          status: "COMPLETED"
        },
        where: { id: session.id }
      })

      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: session.id,
          entityType: "UploadSession",
          eventType: UPLOAD_SESSION_COMPLETED_EVENT,
          metadata: {
            artifactId: artifact.id,
            datasetId: dataset.id,
            datasetVersionId: version.id,
            sizeBytes: dto.sizeBytes,
            versionName
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `Upload session ${session.id} completed`
        }
      })

      // PRD section 4.3 / TASK-025: also surface the immutable RAW
      // DatasetVersion creation as its own user-facing audit event so the
      // frontend lineage view can render it without joining UploadSession.
      await tx.auditEvent.create({
        data: {
          actorUserId: currentUser.id,
          entityId: version.id,
          entityType: "DatasetVersion",
          eventType: RAW_VERSION_CREATED_EVENT,
          metadata: {
            artifactId: artifact.id,
            datasetId: dataset.id,
            uploadSessionId: session.id,
            versionName
          },
          organizationId: project.organizationId,
          projectId: project.id,
          summary: `RAW DatasetVersion ${version.id} created`
        }
      })

      return {
        artifactId: artifact.id,
        datasetVersionId: version.id,
        state: "RAW",
        uploadSession: mapUploadSessionToDto(updatedSession)
      }
    })
  }

  private async handleIdempotentComplete(
    session: UploadSessionRecordLike,
    dto: CompleteUploadSessionDto,
    dataset: DatasetRecord
  ): Promise<CompleteUploadSessionResponseDto> {
    if (!session.completedArtifactId) {
      throw new ConflictException({
        code: "CONFLICT",
        message: "Upload session is COMPLETED but has no artifact reference."
      })
    }
    const artifact = await this.db.artifact.findUnique({
      where: {
        bucket_objectKey: {
          bucket: session.targetBucket,
          objectKey: session.targetObjectKey
        }
      }
    })
    if (!artifact) {
      throw new ConflictException({
        code: "CONFLICT",
        message: "Upload session artifact is missing in the registry."
      })
    }
    const previousSha = artifact.sha256 ?? session.clientSha256 ?? null
    const incomingSha = dto.clientSha256 ?? session.clientSha256 ?? null
    if (previousSha && incomingSha && previousSha !== incomingSha) {
      throw new ConflictException({
        code: "CONFLICT",
        message:
          "Repeated complete payload does not match the previously completed upload."
      })
    }
    const previousSize = artifact.sizeBytes
    const incomingSize = BigInt(dto.sizeBytes)
    if (previousSize !== null && previousSize !== undefined) {
      const prev =
        typeof previousSize === "bigint"
          ? previousSize
          : BigInt(previousSize as number | string)
      if (prev !== incomingSize) {
        throw new ConflictException({
          code: "CONFLICT",
          message:
            "Repeated complete payload does not match the previously completed upload."
        })
      }
    }
    if (dto.uploadedObjectKey !== session.targetObjectKey) {
      throw new ConflictException({
        code: "CONFLICT",
        message:
          "Repeated complete payload does not match the previously completed upload."
      })
    }
    if (!artifact.datasetVersionId) {
      throw new ConflictException({
        code: "CONFLICT",
        message: "Completed artifact has no DatasetVersion reference."
      })
    }
    void dataset
    return {
      artifactId: artifact.id,
      datasetVersionId: artifact.datasetVersionId,
      state: "RAW",
      uploadSession: mapUploadSessionToDto(session)
    }
  }

  private async markFailedChecksum(
    sessionId: string,
    project: ProjectRecord,
    dataset: DatasetRecord,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    await this.db.uploadSession.update({
      data: {
        failureReason: "Reported checksum does not match",
        status: "FAILED_CHECKSUM"
      },
      where: { id: sessionId }
    })
    await this.recordAudit({
      actorUserId: currentUser.id,
      entityId: sessionId,
      entityType: "UploadSession",
      eventType: "UPLOAD_SESSION_FAILED_CHECKSUM",
      organizationId: project.organizationId,
      projectId: project.id,
      summary: `Upload session ${sessionId} marked FAILED_CHECKSUM`
    })
    void dataset
  }

  private async recordAudit(data: AuditEventWriteData): Promise<void> {
    await this.db.auditEvent.create({ data })
  }

  private async allocateRawVersionName(
    tx: UploadSessionsPrismaClient,
    datasetId: string
  ): Promise<string> {
    const last = await tx.datasetVersion.findFirst({
      orderBy: { createdAt: "desc" },
      where: { datasetId }
    })
    if (!last) return "v1"
    const match = /^v(\d+)$/.exec(last.versionName)
    if (!match) return `v${randomVersionSuffix()}`
    const next = Number(match[1]) + 1
    return `v${next}`
  }

  private buildTargetObjectKey(input: {
    bucket: string
    dataset: DatasetRecord
    project: ProjectRecord
    sessionId: string
    filename?: string
  }): string {
    const prefix = this.artifactScopeValidator.buildUploadSessionScopedPrefix({
      datasetId: input.dataset.id,
      organizationId: input.project.organizationId,
      projectId: input.project.id,
      uploadSessionId: input.sessionId
    })
    const filename = sanitizeFilename(input.filename)
    return `${prefix}/${filename}`
  }

  private resolveSignedUrlTtlSeconds(): number {
    const value = this.configService.get<number>(
      "objectStorage.signedUrlTtlSeconds"
    )
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return value
    }
    return UPLOAD_SESSION_DEFAULT_TTL_SECONDS
  }

  private get db(): UploadSessionsPrismaClient {
    return this.prisma as unknown as UploadSessionsPrismaClient
  }
}

function mapUploadSessionToDto(
  session: UploadSessionRecordLike
): UploadSessionDto {
  return {
    completedArtifactId: session.completedArtifactId ?? null,
    completedAt: session.completedAt ? toIsoString(session.completedAt) : null,
    createdAt: toIsoString(session.createdAt),
    datasetId: session.datasetId,
    expiresAt: toIsoString(session.expiresAt),
    failureReason: session.failureReason ?? null,
    requestedByUserId: session.requestedByUserId,
    status: session.status as UploadSessionStatusDto,
    target: {
      bucket: session.targetBucket,
      objectKey: session.targetObjectKey
    },
    uploadSessionId: session.id
  }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function sanitizeFilename(filename: string | undefined): string {
  if (!filename || filename.length === 0) return "raw.archive"
  const sanitized = filename.replace(/[^A-Za-z0-9._-]/g, "_")
  return sanitized.length > 0 ? sanitized : "raw.archive"
}

function generateUploadSessionId(): string {
  return `ups_${randomUUID().replace(/-/g, "")}`
}

function randomVersionSuffix(): string {
  return `${Date.now()}`
}

function isUniqueVersionNameConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const record = error as Record<string, unknown>
  if (record.code !== "P2002") return false
  const meta = record.meta
  if (!meta || typeof meta !== "object") return true
  const target = (meta as Record<string, unknown>).target
  return Array.isArray(target)
    ? target.includes("datasetId") && target.includes("versionName")
    : true
}
