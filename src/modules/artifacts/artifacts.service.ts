import {
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import type {
  AuditEventWriteData,
  MembershipRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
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
    const visibility = artifact.visibility as ArtifactVisibility
    const signedDownloadAvailable = this.canIssueSignedUrl(
      visibility,
      currentUser
    )
    return mapArtifactToPreviewDto(artifact, { signedDownloadAvailable })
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
        bucket: artifact.bucket,
        filenameHint,
        objectKey: artifact.objectKey,
        organizationId: artifact.organizationId,
        projectId: artifact.projectId,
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

    await this.assertProjectMembership(artifact.projectId, currentUser)
    this.assertVisibilityAllowed(
      artifact.visibility as ArtifactVisibility,
      currentUser
    )
    return artifact
  }

  private async assertProjectMembership(
    projectId: string,
    currentUser: CurrentUserPayload
  ): Promise<void> {
    if (currentUser.role === GlobalRole.ADMIN) return

    const memberships = await this.db.membership.findMany({
      where: { projectId, userId: currentUser.id }
    })
    if (memberships.length === 0) throw new ForbiddenException("Forbidden")
  }

  private assertVisibilityAllowed(
    visibility: ArtifactVisibility,
    currentUser: CurrentUserPayload
  ): void {
    if (
      visibility === "SYSTEM_INTERNAL" &&
      currentUser.role !== GlobalRole.ADMIN
    ) {
      throw new ForbiddenException("Forbidden")
    }
    if (
      visibility === "PRIVACY_RESTRICTED" &&
      currentUser.role !== GlobalRole.ADMIN &&
      currentUser.role !== GlobalRole.RISK_OFFICER
    ) {
      throw new ForbiddenException("Forbidden")
    }
  }

  private canIssueSignedUrl(
    visibility: ArtifactVisibility,
    currentUser: CurrentUserPayload
  ): boolean {
    if (visibility === "SYSTEM_INTERNAL") {
      return currentUser.role === GlobalRole.ADMIN
    }
    if (visibility === "PRIVACY_RESTRICTED") {
      return (
        currentUser.role === GlobalRole.ADMIN ||
        currentUser.role === GlobalRole.RISK_OFFICER
      )
    }
    return true
  }

  private get db(): ArtifactsPrismaClient {
    return this.prisma as unknown as ArtifactsPrismaClient
  }
}
