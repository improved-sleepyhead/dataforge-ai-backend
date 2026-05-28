/**
 * Helpers for emulating the Python ML service status bridge in e2e tests.
 *
 * The internal `/internal/jobs/:jobId/events` endpoint is protected by
 * ServiceSignatureGuard. Tests cannot post without a valid HMAC signature,
 * so we re-use the same sign primitives that the controller validates.
 */
import { randomUUID } from "node:crypto"

import {
  createBodyHash,
  createServiceSignature,
  SERVICE_SIGNATURE_HEADERS
} from "src/common/guards/service-signature.guard"

export interface SignBridgeRequestInput {
  body: object
  jobId: string
  organizationId?: string
  projectId?: string
  secret: string
  service?: string
  timestamp?: string
}

export interface SignedBridgeRequest {
  body: object
  headers: Record<string, string>
  url: string
}

export function signBridgeRequest({
  body,
  jobId,
  organizationId,
  projectId,
  secret,
  service = "dataforgeai-ml-service",
  timestamp
}: SignBridgeRequestInput): SignedBridgeRequest {
  const url = `/api/v1/internal/jobs/${jobId}/events`
  const requestId = randomUUID()
  const ts = timestamp ?? new Date().toISOString()
  const bodyHash = createBodyHash(body)
  const signature = createServiceSignature({
    bodyHash,
    method: "POST",
    organizationId,
    path: url,
    projectId,
    requestId,
    secret,
    service,
    timestamp: ts
  })
  const headers: Record<string, string> = {
    [SERVICE_SIGNATURE_HEADERS.bodyHash]: bodyHash,
    [SERVICE_SIGNATURE_HEADERS.requestId]: requestId,
    [SERVICE_SIGNATURE_HEADERS.service]: service,
    [SERVICE_SIGNATURE_HEADERS.signature]: signature,
    [SERVICE_SIGNATURE_HEADERS.timestamp]: ts
  }
  if (organizationId) {
    headers[SERVICE_SIGNATURE_HEADERS.organizationId] = organizationId
  }
  if (projectId) {
    headers[SERVICE_SIGNATURE_HEADERS.projectId] = projectId
  }
  return { body, headers, url }
}
