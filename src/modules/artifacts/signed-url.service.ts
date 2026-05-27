import { ForbiddenException, Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { PrismaService } from "../../prisma/prisma.service"
import {
  ObjectStorageService,
  type SignedDownloadUrlResult
} from "./object-storage.service"

export type ArtifactVisibility =
  | "PRIVACY_RESTRICTED"
  | "PUBLIC_WITHIN_PROJECT"
  | "RESTRICTED"
  | "SYSTEM_INTERNAL"

export interface IssueSignedDownloadUrlInput {
  artifactId: string
  bucket: string
  filenameHint?: string
  objectKey: string
  organizationId: string
  projectId: string
  visibility: ArtifactVisibility
}

export interface SignedDownloadUrlIssued extends SignedDownloadUrlResult {
  artifactId: string
  visibility: ArtifactVisibility
}

const RESTRICTED_VISIBILITY: ArtifactVisibility[] = [
  "RESTRICTED",
  "PRIVACY_RESTRICTED"
]

const SIGNED_URL_ISSUED_EVENT = "SIGNED_URL_ISSUED"

@Injectable()
export class SignedUrlService {
  constructor(
    private readonly configService: ConfigService,
    private readonly objectStorageService: ObjectStorageService,
    private readonly prisma: PrismaService
  ) {}

  async issueDownloadUrl(
    input: IssueSignedDownloadUrlInput,
    currentUser: CurrentUserPayload
  ): Promise<SignedDownloadUrlIssued> {
    this.assertVisibilityAccess(input.visibility, currentUser)

    const ttl = this.configService.getOrThrow<number>(
      "objectStorage.signedUrlTtlSeconds"
    )

    const signed = await this.objectStorageService.getSignedDownloadUrl({
      bucket: input.bucket,
      contentDisposition: this.buildContentDisposition(input.filenameHint),
      expiresInSeconds: ttl,
      objectKey: input.objectKey
    })

    if (RESTRICTED_VISIBILITY.includes(input.visibility)) {
      await this.recordRestrictedAudit(input, currentUser, signed)
    }

    return {
      artifactId: input.artifactId,
      expiresAtIso: signed.expiresAtIso,
      expiresInSeconds: signed.expiresInSeconds,
      url: signed.url,
      visibility: input.visibility
    }
  }

  private assertVisibilityAccess(
    visibility: ArtifactVisibility,
    currentUser: CurrentUserPayload
  ): void {
    if (
      visibility === "SYSTEM_INTERNAL" &&
      currentUser.role !== GlobalRole.ADMIN
    ) {
      throw new ForbiddenException(
        "Signed URLs are not allowed for SYSTEM_INTERNAL artifacts"
      )
    }

    if (
      visibility === "PRIVACY_RESTRICTED" &&
      currentUser.role !== GlobalRole.ADMIN &&
      currentUser.role !== GlobalRole.RISK_OFFICER
    ) {
      throw new ForbiddenException(
        "Privacy-restricted artifacts require ADMIN or RISK_OFFICER role"
      )
    }
  }

  private buildContentDisposition(
    filenameHint: string | undefined
  ): string | undefined {
    if (!filenameHint) return undefined

    const sanitized = filenameHint.replace(/[^A-Za-z0-9._-]/g, "_")
    return `attachment; filename="${sanitized}"`
  }

  private async recordRestrictedAudit(
    input: IssueSignedDownloadUrlInput,
    currentUser: CurrentUserPayload,
    signed: SignedDownloadUrlResult
  ): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: currentUser.id,
        entityId: input.artifactId,
        entityType: "Artifact",
        eventType: SIGNED_URL_ISSUED_EVENT,
        metadata: {
          bucket: input.bucket,
          expiresAtIso: signed.expiresAtIso,
          expiresInSeconds: signed.expiresInSeconds,
          objectKey: input.objectKey,
          visibility: input.visibility
        },
        organizationId: input.organizationId,
        projectId: input.projectId,
        summary: `Signed URL issued for ${input.visibility} artifact ${input.artifactId}`
      }
    })
  }
}
