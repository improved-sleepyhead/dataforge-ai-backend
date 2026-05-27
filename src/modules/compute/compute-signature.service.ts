import { createHmac } from "node:crypto"
import { randomUUID } from "node:crypto"

import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { createBodyHash } from "src/common/guards/service-signature.guard"

/**
 * Header names backend sets when calling Python ML Service. Identical names
 * (and casing) are validated by the inbound ServiceSignatureGuard for the
 * status bridge so the two sides share the same wire shape (PRD §6.2).
 */
export const COMPUTE_OUTBOUND_SIGNATURE_HEADERS = {
  bodyHash: "X-DataForge-Body-SHA256",
  organizationId: "X-DataForge-Organization-Id",
  projectId: "X-DataForge-Project-Id",
  requestId: "X-DataForge-Request-Id",
  service: "X-DataForge-Service",
  signature: "X-DataForge-Signature",
  timestamp: "X-DataForge-Timestamp"
} as const

export interface OutboundSignatureInput {
  /** Canonical request body object or serialized body used to calculate body hash. */
  body?: unknown
  /** HTTP method (GET/POST/...). */
  method: string
  /** Optional organization scope included in the signature payload. */
  organizationId?: string
  /** Path of the request, including leading slash. Query string included if present. */
  path: string
  /** Optional project scope included in the signature payload. */
  projectId?: string
  /** Optional override for testability. */
  requestId?: string
  /** Optional override for testability. */
  timestamp?: string
}

export interface OutboundSignatureHeaders {
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.bodyHash]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.organizationId]?: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.projectId]?: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]: string
}

/**
 * ComputeSignatureService produces the HMAC-SHA256 signature and mandatory
 * service headers backend uses to authenticate outbound requests to Python
 * ML Service (PRD §6.2). The signature payload is bound to method, path,
 * request id, timestamp, canonical body hash and optional org/project scope.
 */
@Injectable()
export class ComputeSignatureService {
  constructor(private readonly configService: ConfigService) {}

  buildHeaders(input: OutboundSignatureInput): OutboundSignatureHeaders {
    const secret = this.configService.getOrThrow<string>(
      "compute.signingSecret"
    )
    if (!secret || secret.trim().length === 0) {
      throw new Error(
        "Compute signing secret is not configured (set COMPUTE_SIGNING_SECRET)."
      )
    }
    const service = this.configService.getOrThrow<string>(
      "compute.serviceIdentity"
    )
    const requestId = input.requestId ?? `req_${randomUUID().replace(/-/g, "")}`
    const timestamp = input.timestamp ?? new Date().toISOString()
    const bodyHash = createBodyHash(input.body)
    const signature = createHmac("sha256", secret)
      .update(
        [
          service,
          timestamp,
          requestId,
          input.method.toUpperCase(),
          input.path,
          bodyHash,
          input.organizationId ?? "",
          input.projectId ?? ""
        ].join("\n")
      )
      .digest("hex")

    return {
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.bodyHash]: bodyHash,
      ...(input.organizationId
        ? {
            [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.organizationId]:
              input.organizationId
          }
        : {}),
      ...(input.projectId
        ? { [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.projectId]: input.projectId }
        : {}),
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]: requestId,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]: service,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]: signature,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]: timestamp
    }
  }
}
