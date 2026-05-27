import type { ConfigService } from "@nestjs/config"

import { ComputeClientService } from "./compute-client.service"
import { ComputeErrorCode, ComputeServiceError } from "./compute-errors"
import {
  COMPUTE_OUTBOUND_SIGNATURE_HEADERS,
  ComputeSignatureService
} from "./compute-signature.service"
import type { ComputeHttpClient, ComputeHttpRequest } from "./compute-http"

const BASE_URL = "http://dataforgeai-ml-service:8000"
const SECRET = "compute-test-secret"
const SERVICE = "dataforgeai-backend"

function createConfig(): ConfigService {
  return {
    getOrThrow: (key: string) => {
      if (key === "compute.baseUrl") return BASE_URL
      if (key === "compute.healthTimeoutMs") return 5_000
      if (key === "compute.jobTimeoutMs") return 30_000
      if (key === "compute.signingSecret") return SECRET
      if (key === "compute.serviceIdentity") return SERVICE
      throw new Error(`Missing config: ${key}`)
    }
  } as unknown as ConfigService
}

interface MockHttpResult {
  body: string
  headers?: Record<string, string>
  status: number
}

function createHttpMock(
  result: MockHttpResult | (() => MockHttpResult | Promise<MockHttpResult>)
): { http: ComputeHttpClient; sentRequests: ComputeHttpRequest[] } {
  const sentRequests: ComputeHttpRequest[] = []
  const http: ComputeHttpClient = {
    send: async (request: ComputeHttpRequest) => {
      sentRequests.push(request)
      const resolved = typeof result === "function" ? await result() : result
      return {
        body: resolved.body,
        headers: resolved.headers ?? {},
        status: resolved.status
      }
    }
  }
  return { http, sentRequests }
}

function buildClient(http: ComputeHttpClient): ComputeClientService {
  const config = createConfig()
  const signature = new ComputeSignatureService(config)
  return new ComputeClientService(config, signature, http)
}

describe("ComputeClientService", () => {
  it("calls health endpoint with signed headers and short timeout", async () => {
    const { http, sentRequests } = createHttpMock({
      body: JSON.stringify({ status: "ok" }),
      status: 200
    })
    const client = buildClient(http)

    const result = await client.health()
    expect(result).toEqual({ status: "ok" })

    expect(sentRequests).toHaveLength(1)
    const request = sentRequests[0]
    expect(request.method).toBe("GET")
    expect(request.url).toBe(`${BASE_URL}/internal/health`)
    expect(request.timeoutMs).toBe(5_000)
    expect(request.headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.service]).toBe(
      SERVICE
    )
    expect(
      request.headers[COMPUTE_OUTBOUND_SIGNATURE_HEADERS.signature]
    ).toEqual(expect.stringMatching(/^[a-f0-9]{64}$/))
  })

  it("dispatchAnalyze posts mapped payload with signed headers and longer timeout", async () => {
    const { http, sentRequests } = createHttpMock({
      body: JSON.stringify({
        compute_run_id: "dagster_run_1",
        platform_job_id: "pj_1",
        status: "ACCEPTED"
      }),
      status: 202
    })
    const client = buildClient(http)

    const response = await client.dispatchAnalyze({
      callbackEndpoint: "https://backend/internal/jobs/pj_1/events",
      datasetId: "dataset_1",
      datasetVersionId: "dv_1",
      organizationId: "org_1",
      platformJobId: "pj_1",
      policyVersion: "banking_strict_v1",
      projectId: "project_1",
      riskProfile: "banking_strict",
      sourceArtifacts: [
        {
          artifactId: "art_raw_1",
          kind: "RAW_ARCHIVE",
          uri: "s3://dataforgeai-artifacts/orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1/raw.zip"
        }
      ]
    })
    expect(response.status).toBe("ACCEPTED")
    expect(response.compute_run_id).toBe("dagster_run_1")

    const request = sentRequests[0]
    expect(request.method).toBe("POST")
    expect(request.url).toBe(`${BASE_URL}/internal/jobs/analyze`)
    expect(request.timeoutMs).toBe(30_000)
    expect(request.headers["Content-Type"]).toBe("application/json")

    const parsedBody: unknown = request.body ? JSON.parse(request.body) : null
    expect(parsedBody).toMatchObject({
      dataset_id: "dataset_1",
      dataset_version_id: "dv_1",
      mode: "ANALYZE_ONLY",
      organization_id: "org_1",
      platform_job_id: "pj_1",
      policy: {
        policy_version: "banking_strict_v1",
        risk_profile: "banking_strict"
      },
      project_id: "project_1",
      callback: {
        job_event_endpoint: "https://backend/internal/jobs/pj_1/events"
      }
    })
  })

  it("maps 5xx to COMPUTE_SERVICE_UNAVAILABLE retryable error", async () => {
    const { http } = createHttpMock({ body: "boom", status: 503 })
    const client = buildClient(http)

    try {
      await client.health()
      throw new Error("should not reach here")
    } catch (error) {
      expect(error).toBeInstanceOf(ComputeServiceError)
      if (error instanceof ComputeServiceError) {
        expect(error.code).toBe(ComputeErrorCode.COMPUTE_SERVICE_UNAVAILABLE)
        expect(error.retryable).toBe(true)
      }
    }
  })

  it("maps 4xx to COMPUTE_JOB_FAILED non-retryable error", async () => {
    const { http } = createHttpMock({ body: "bad", status: 400 })
    const client = buildClient(http)

    try {
      await client.dispatchExportPackage({
        callbackEndpoint: "https://b/x",
        datasetId: "ds",
        datasetVersionId: "dv",
        exportFormat: "PARQUET",
        organizationId: "o",
        platformJobId: "pj",
        policyVersion: "v",
        projectId: "p",
        riskProfile: "mvp_safe"
      })
      throw new Error("should not reach here")
    } catch (error) {
      expect(error).toBeInstanceOf(ComputeServiceError)
      if (error instanceof ComputeServiceError) {
        expect(error.code).toBe(ComputeErrorCode.COMPUTE_JOB_FAILED)
        expect(error.retryable).toBe(false)
      }
    }
  })

  it("maps transport errors to COMPUTE_SERVICE_UNAVAILABLE retryable", async () => {
    const http: ComputeHttpClient = {
      send: () => Promise.reject(new Error("ECONNREFUSED"))
    }
    const client = buildClient(http)

    try {
      await client.version()
      throw new Error("should not reach here")
    } catch (error) {
      expect(error).toBeInstanceOf(ComputeServiceError)
      if (error instanceof ComputeServiceError) {
        expect(error.code).toBe(ComputeErrorCode.COMPUTE_SERVICE_UNAVAILABLE)
        expect(error.retryable).toBe(true)
        // Raw provider message must not surface verbatim to upstream callers.
        expect(error.message).not.toContain("ECONNREFUSED")
      }
    }
  })

  it("maps invalid JSON body to COMPUTE_INVALID_RESPONSE", async () => {
    const { http } = createHttpMock({
      body: "<<not-json>>",
      status: 200
    })
    const client = buildClient(http)

    try {
      await client.capabilities()
      throw new Error("should not reach here")
    } catch (error) {
      expect(error).toBeInstanceOf(ComputeServiceError)
      if (error instanceof ComputeServiceError) {
        expect(error.code).toBe(ComputeErrorCode.COMPUTE_INVALID_RESPONSE)
      }
    }
  })

  it("encodes computeRunId in cancel path", async () => {
    const { http, sentRequests } = createHttpMock({
      body: JSON.stringify({
        compute_run_id: "run/with weird ?chars",
        status: "CANCEL_REQUESTED"
      }),
      status: 200
    })
    const client = buildClient(http)

    await client.cancelJob("run/with weird ?chars")
    expect(sentRequests[0].url).toBe(
      `${BASE_URL}/internal/jobs/run%2Fwith%20weird%20%3Fchars/cancel`
    )
  })
})
