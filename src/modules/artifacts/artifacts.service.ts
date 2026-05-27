import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"
import type {
  AuditEventWriteData,
  MembershipRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import {
  type ArtifactRecordLike,
  mapArtifactToDto,
  mapArtifactToPreviewDto
} from "./artifact.mapper"
import { ArtifactDto } from "./dto/artifact.dto"
import { ArtifactPreviewDto } from "./dto/artifact-preview.dto"
import { type ArtifactVisibility, SignedUrlService } from "./signed-url.service"
import type { SignedDownloadUrlResponseDto } from "./dto/signed-download-url.dto"

interface ArtifactsPrismaClient {
  artifact: {
    findUnique(args: {
      where: { id: string }
    }): Promise<ArtifactRecordLike | null>
  }
  auditEvent: {
    create(args: { data: AuditEventWriteData }): Promise<unknown>
  }
  membership: {
    findMany(args: {
      where: Record<string, unknown>
    }): Promise<MembershipRecord[]>
  }
}

@Injectable()
export class ArtifactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly signedUrlService: SignedUrlService
  ) {}

  async getById(
    artifactId: string,
    currentUser: CurrentUserPayload
  ): Promise<ArtifactDto> {
    const artifact = await this.loadArtifact(artifactId, currentUser)
    return mapArtifactToDto(artifact)
  }

  async getPreviewSummary(
    artifactId: string,
    currentUser: CurrentUserPayload
  ): Promise<ArtifactPreviewDto> {
    const artifact = await this.loadArtifact(artifactId, currentUser)
    return mapArtifactToPreviewDto(artifact, { signedDownloadAvailable: true })
  }

  async issueSignedDownloadUrl(
    artifactId: string,
    filenameHint: string | undefined,
    currentUser: CurrentUserPayload
  ): Promise<SignedDownloadUrlResponseDto> {
    const artifact = await this.loadArtifact(artifactId, currentUser)
    const visibility = artifact.visibility as ArtifactVisibility

    const issued = await this.signedUrlService.issueDownloadUrl(
      {
        artifactId: artifact.id,
        artifactKind: artifact.kind,
        bucket: artifact.bucket,
        filenameHint,
        objectKey: artifact.objectKey,
        organizationId: artifact.organizationId,
        projectId: artifact.projectId,
        sha256: artifact.sha256 ?? undefined,
        visibility
      },
      currentUser
    )

    return {
      artifactId: issued.artifactId,
      expiresAtIso: issued.expiresAtIso,
      expiresInSeconds: issued.expiresInSeconds,
      url: issued.url,
      visibility: issued.visibility
    }
  }

  private async loadArtifact(
    artifactId: string,
    currentUser: CurrentUserPayload
  ): Promise<ArtifactRecordLike> {
    const artifact = await this.db.artifact.findUnique({
      where: { id: artifactId }
    })
    if (!artifact) throw new NotFoundException("Artifact not found")

    await this.assertArtifactAccess(artifact, currentUser)
    return artifact
  }

  private async assertArtifactAccess(
    artifact: ArtifactRecordLike,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    const projectMemberships = await this.db.membership.findMany({
      where: { projectId: artifact.projectId, userId: currentUser.id }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: artifact.organizationId,
        projectId: null,
        userId: currentUser.id
      }
    })
    const access = this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      artifact.projectId
    )

    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.PROJECT_VIEW
      )
    ) {
      throw new ForbiddenException("Forbidden")
    }

    const visibility = artifact.visibility as ArtifactVisibility
    if (visibility === "SYSTEM_INTERNAL") {
      throw new ForbiddenException("Forbidden")
    }
    if (
      (visibility === "RESTRICTED" || visibility === "PRIVACY_RESTRICTED") &&
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED
      )
    ) {
      throw new ForbiddenException("Forbidden")
    }
  }

  private get db(): ArtifactsPrismaClient {
    return this.prisma as unknown as ArtifactsPrismaClient
  }
}
