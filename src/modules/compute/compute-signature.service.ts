import { createHmac } from "node:crypto"
import { randomUUID } from "node:crypto"

import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

/**
 * Header names backend sets when calling Python ML Service. Identical names
 * (and casing) are validated by the inbound ServiceSignatureGuard for the
 * status bridge so the two sides share the same wire shape (PRD §6.2).
 */
export const COMPUTE_OUTBOUND_SIGNATURE_HEADERS = {
  requestId: "X-DataForge-Request-Id",
  service: "X-DataForge-Service",
  signature: "X-DataForge-Signature",
  timestamp: "X-DataForge-Timestamp"
} as const

export interface OutboundSignatureInput {
  /** HTTP method (GET/POST/...). */
  method: string
  /** Path of the request, including leading slash. Query string included if present. */
  path: string
  /** Optional override for testability. */
  requestId?: string
  /** Optional override for testability. */
  timestamp?: string
}

export interface OutboundSignatureHeaders {
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]: string
  [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]: string
}

/**
 * ComputeSignatureService produces the HMAC-SHA256 signature and the four
 * mandatory headers backend uses to authenticate outbound requests to the
 * Python ML Service (PRD §6.2). The signature payload follows the exact
 * formula validated by ServiceSignatureGuard:
 *
 *   service \n timestamp \n requestId \n METHOD \n path
 *
 * The service is deterministic for given (method, path, requestId,
 * timestamp) inputs, which lets us assert exact headers in unit tests.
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
    const signature = createHmac("sha256", secret)
      .update(
        [
          service,
          timestamp,
          requestId,
          input.method.toUpperCase(),
          input.path
        ].join("\n")
      )
      .digest("hex")

    return {
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]: requestId,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]: service,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]: signature,
      [COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]: timestamp
    }
  }
}
