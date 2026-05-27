import type { ConfigService } from "@nestjs/config"
import { createHmac } from "node:crypto"

import {
  COMPUTE_OUTBOUND_SIGNATURE_HEADERS,
  ComputeSignatureService
} from "./compute-signature.service"

const SECRET = "compute-test-secret"
const SERVICE = "dataforgeai-backend"

function createConfigService(): ConfigService {
  return {
    getOrThrow: (key: string) => {
      if (key === "compute.signingSecret") return SECRET
      if (key === "compute.serviceIdentity") return SERVICE
      throw new Error(`Missing config: ${key}`)
    }
  } as unknown as ConfigService
}

describe("ComputeSignatureService", () => {
  it("returns the four required headers with stable identity and timestamp", () => {
    const service = new ComputeSignatureService(createConfigService())
    const headers = service.buildHeaders({
      method: "POST",
      path: "/internal/jobs/analyze",
      requestId: "req_test_1",
      timestamp: "2026-05-27T10:00:00.000Z"
    })

    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]).toBe(SERVICE)
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]).toBe(
      "req_test_1"
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]).toBe(
      "2026-05-27T10:00:00.000Z"
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.bodyHash]).toEqual(
      expect.stringMatching(/^[a-f0-9]{64}$/)
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]).toEqual(
      expect.stringMatching(/^[a-f0-9]{64}$/)
    )
  })

  it("produces deterministic signatures for the same inputs", () => {
    const service = new ComputeSignatureService(createConfigService())

    const a = service.buildHeaders({
      method: "POST",
      path: "/internal/jobs/analyze",
      requestId: "req_test_42",
      timestamp: "2026-05-27T10:00:00.000Z"
    })
    const b = service.buildHeaders({
      method: "POST",
      path: "/internal/jobs/analyze",
      requestId: "req_test_42",
      timestamp: "2026-05-27T10:00:00.000Z"
    })
    expect(a[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]).toBe(
      b[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]
    )
  })

  it("matches the inbound ServiceSignatureGuard formula with body hash and scope", () => {
    const service = new ComputeSignatureService(createConfigService())
    const requestId = "req_test_99"
    const timestamp = "2026-05-27T11:00:00.000Z"
    const method = "POST"
    const path = "/internal/jobs/export-package"

    const body = { organization_id: "org_1", project_id: "project_1" }
    const headers = service.buildHeaders({
      body,
      method,
      organizationId: "org_1",
      path,
      projectId: "project_1",
      requestId,
      timestamp
    })
    const expected = createHmac("sha256", SECRET)
      .update(
        [
          SERVICE,
          timestamp,
          requestId,
          method,
          path,
          headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.bodyHash],
          "org_1",
          "project_1"
        ].join("\n")
      )
      .digest("hex")

    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.organizationId]).toBe(
      "org_1"
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.projectId]).toBe(
      "project_1"
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]).toBe(expected)
  })

  it("uppercases the method before signing", () => {
    const service = new ComputeSignatureService(createConfigService())
    const requestId = "req_case"
    const timestamp = "2026-05-27T12:00:00.000Z"

    const a = service.buildHeaders({
      method: "post",
      path: "/internal/health",
      requestId,
      timestamp
    })
    const b = service.buildHeaders({
      method: "POST",
      path: "/internal/health",
      requestId,
      timestamp
    })
    expect(a[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]).toBe(
      b[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]
    )
  })

  it("auto-generates request id and timestamp when not provided", () => {
    const service = new ComputeSignatureService(createConfigService())
    const headers = service.buildHeaders({
      method: "GET",
      path: "/internal/health"
    })

    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.requestId]).toEqual(
      expect.stringMatching(/^req_[a-f0-9]+$/)
    )
    expect(headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.timestamp]).toEqual(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)
    )
  })
})
