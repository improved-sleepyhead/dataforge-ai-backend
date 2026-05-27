import { Inject, Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import {
  mapActionPlanPreviewRequest,
  mapAnalyzeRequest,
  mapApplySelectedActionsRequest,
  mapExportPackageRequest,
  type BackendActionPlanPreviewInput,
  type BackendAnalyzeInput,
  type BackendApplySelectedActionsInput,
  type BackendExportInput
} from "./compute-contract.mapper"
import { ComputeErrorCode, ComputeServiceError } from "./compute-errors"
import {
  COMPUTE_HTTP_CLIENT,
  type ComputeHttpClient,
  type ComputeHttpResponse
} from "./compute-http"
import { ComputeSignatureService } from "./compute-signature.service"
import type {
  ComputeCancelResponseDto,
  ComputeCapabilitiesDto,
  ComputeHealthDto,
  ComputeJobAcceptedResponseDto,
  ComputeVersionDto
} from "./dto/compute-contract.dto"

/**
 * The single boundary between backend and the Python ML Service (PRD §6 +
 * AGENTS.md "ComputeClientService is the only Python HTTP boundary").
 *
 * All long-running calls return ACCEPTED references; backend never holds an
 * HTTP connection until a compute job finishes. Job progress flows back via
 * the inbound status bridge endpoint (TASK-016).
 *
 * Errors are mapped to stable ComputeErrorCode values; raw provider errors
 * never propagate further.
 */
@Injectable()
export class ComputeClientService {
  private readonly logger = new Logger(ComputeClientService.name)

  constructor(
    private readonly configService: ConfigService,
    private readonly signatureService: ComputeSignatureService,
    @Inject(COMPUTE_HTTP_CLIENT) private readonly http: ComputeHttpClient
  ) {}

  /** Quick liveness probe — short timeout, retry-safe. */
  async health(): Promise<ComputeHealthDto> {
    return this.requestJson<ComputeHealthDto>({
      method: "GET",
      path: "/internal/health",
      timeoutMs: this.healthTimeoutMs()
    })
  }

  /** Compute service version. Retry-safe. */
  async version(): Promise<ComputeVersionDto> {
    return this.requestJson<ComputeVersionDto>({
      method: "GET",
      path: "/internal/version",
      timeoutMs: this.healthTimeoutMs()
    })
  }

  /** Pull the capability snapshot used by CapabilityService. Retry-safe. */
  async capabilities(): Promise<ComputeCapabilitiesDto> {
    return this.requestJson<ComputeCapabilitiesDto>({
      method: "GET",
      path: "/internal/capabilities",
      timeoutMs: this.healthTimeoutMs()
    })
  }

  /** Dispatch ANALYZE_ONLY. Returns ACCEPTED reference; do not wait. */
  async dispatchAnalyze(
    input: BackendAnalyzeInput
  ): Promise<ComputeJobAcceptedResponseDto> {
    const payload = mapAnalyzeRequest(input)
    return this.requestJson<ComputeJobAcceptedResponseDto>({
      body: payload,
      method: "POST",
      path: "/internal/jobs/analyze",
      timeoutMs: this.jobTimeoutMs()
    })
  }

  /** Dispatch PREVIEW_ACTION_PLAN. */
  async dispatchActionPlanPreview(
    input: BackendActionPlanPreviewInput
  ): Promise<ComputeJobAcceptedResponseDto> {
    const payload = mapActionPlanPreviewRequest(input)
    return this.requestJson<ComputeJobAcceptedResponseDto>({
      body: payload,
      method: "POST",
      path: "/internal/jobs/action-plan-preview",
      timeoutMs: this.jobTimeoutMs()
    })
  }

  /** Dispatch APPLY_SELECTED_ACTIONS. */
  async dispatchApplySelectedActions(
    input: BackendApplySelectedActionsInput
  ): Promise<ComputeJobAcceptedResponseDto> {
    const payload = mapApplySelectedActionsRequest(input)
    return this.requestJson<ComputeJobAcceptedResponseDto>({
      body: payload,
      method: "POST",
      path: "/internal/jobs/apply-selected-actions",
      timeoutMs: this.jobTimeoutMs()
    })
  }

  /** Dispatch EXPORT_DATASET. */
  async dispatchExportPackage(
    input: BackendExportInput
  ): Promise<ComputeJobAcceptedResponseDto> {
    const payload = mapExportPackageRequest(input)
    return this.requestJson<ComputeJobAcceptedResponseDto>({
      body: payload,
      method: "POST",
      path: "/internal/jobs/export-package",
      timeoutMs: this.jobTimeoutMs()
    })
  }

  /** Best-effort cancel of a running compute run. */
  async cancelJob(computeRunId: string): Promise<ComputeCancelResponseDto> {
    return this.requestJson<ComputeCancelResponseDto>({
      method: "POST",
      path: `/internal/jobs/${encodeURIComponent(computeRunId)}/cancel`,
      timeoutMs: this.jobTimeoutMs()
    })
  }

  private async requestJson<TResponse>(input: {
    body?: object
    method: string
    path: string
    timeoutMs: number
  }): Promise<TResponse> {
    const url = `${this.baseUrl()}${input.path}`
    const scope = readComputeScope(input.body)
    const headers = this.signatureService.buildHeaders({
      body: input.body,
      method: input.method,
      organizationId: scope.organizationId,
      path: input.path,
      projectId: scope.projectId
    })
    const requestHeaders: Record<string, string> = {
      ...headers,
      Accept: "application/json"
    }
    let body: string | undefined
    if (input.body !== undefined) {
      body = JSON.stringify(input.body)
      requestHeaders["Content-Type"] = "application/json"
    }

    let response: ComputeHttpResponse
    try {
      response = await this.http.send({
        body,
        headers: requestHeaders,
        method: input.method,
        timeoutMs: input.timeoutMs,
        url
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Compute service unreachable"
      this.logger.warn(
        `Compute call ${input.method} ${input.path} failed transport: ${message}`
      )
      throw new ComputeServiceError({
        code: ComputeErrorCode.COMPUTE_SERVICE_UNAVAILABLE,
        details: { method: input.method, path: input.path },
        message: "Compute service is currently unavailable.",
        retryable: true
      })
    }

    if (response.status < 200 || response.status >= 300) {
      const retryable = response.status >= 500 || response.status === 408
      const code =
        response.status >= 500
          ? ComputeErrorCode.COMPUTE_SERVICE_UNAVAILABLE
          : ComputeErrorCode.COMPUTE_JOB_FAILED
      this.logger.warn(
        `Compute call ${input.method} ${input.path} returned ${response.status}`
      )
      throw new ComputeServiceError({
        code,
        details: { httpStatus: response.status },
        message: `Compute service returned HTTP ${response.status}.`,
        retryable
      })
    }

    if (!response.body) {
      // Some endpoints (cancel) may legitimately return empty body. Caller
      // typescript expects an object, so we synthesize an empty one.
      return {} as TResponse
    }

    try {
      return JSON.parse(response.body) as TResponse
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid JSON response"
      this.logger.warn(
        `Compute call ${input.method} ${input.path} returned invalid JSON: ${message}`
      )
      throw new ComputeServiceError({
        code: ComputeErrorCode.COMPUTE_INVALID_RESPONSE,
        details: { method: input.method, path: input.path },
        message: "Compute service returned a non-JSON response.",
        retryable: false
      })
    }
  }

  private baseUrl(): string {
    return this.configService.getOrThrow<string>("compute.baseUrl")
  }

  private healthTimeoutMs(): number {
    return this.configService.getOrThrow<number>("compute.healthTimeoutMs")
  }

  private jobTimeoutMs(): number {
    return this.configService.getOrThrow<number>("compute.jobTimeoutMs")
  }
}

function readComputeScope(body: object | undefined): {
  organizationId?: string
  projectId?: string
} {
  if (!body || typeof body !== "object") return {}
  const record = body as Record<string, unknown>
  return {
    organizationId:
      typeof record.organization_id === "string"
        ? record.organization_id
        : undefined,
    projectId:
      typeof record.project_id === "string" ? record.project_id : undefined
  }
}
