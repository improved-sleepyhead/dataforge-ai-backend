import { ForbiddenException, Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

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
  artifactKind?: string
  bucket: string
  filenameHint?: string
  objectKey: string
  organizationId: string
  projectId: string
  sha256?: string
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
    this.assertUserFacingVisibility(input.visibility)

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

  private assertUserFacingVisibility(visibility: ArtifactVisibility): void {
    if (visibility === "SYSTEM_INTERNAL") {
      throw new ForbiddenException(
        "Signed URLs are not allowed for SYSTEM_INTERNAL artifacts through user routes"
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
          artifactId: input.artifactId,
          artifactKind: input.artifactKind ?? null,
          bucket: input.bucket,
          expiresAtIso: signed.expiresAtIso,
          expiresInSeconds: signed.expiresInSeconds,
          sha256: input.sha256 ?? null,
          visibility: input.visibility
        },
        organizationId: input.organizationId,
        projectId: input.projectId,
        summary: `Signed URL issued for ${input.visibility} artifact ${input.artifactId}`
      }
    })
  }
}
