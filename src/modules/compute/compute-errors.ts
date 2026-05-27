/**
 * Stable error codes for the compute integration boundary (PRD §6 +
 * common steering 04 API contracts/errors). Backend returns these codes to
 * upstream callers; raw provider errors and Python stack traces never leak.
 */
export const ComputeErrorCode = {
  /** Compute returned an explicit failure for a job-creation/cancel call. */
  COMPUTE_JOB_FAILED: "COMPUTE_JOB_FAILED",
  /** Network/timeout/non-2xx response from compute service. */
  COMPUTE_SERVICE_UNAVAILABLE: "COMPUTE_SERVICE_UNAVAILABLE",
  /** Compute payload returned by Python failed schema/JSON validation. */
  COMPUTE_INVALID_RESPONSE: "COMPUTE_INVALID_RESPONSE"
} as const

export type ComputeErrorCodeName =
  (typeof ComputeErrorCode)[keyof typeof ComputeErrorCode]

export interface ComputeErrorPayload {
  code: ComputeErrorCodeName
  details?: Record<string, unknown>
  message: string
  retryable: boolean
}

export class ComputeServiceError extends Error {
  readonly code: ComputeErrorCodeName
  readonly details?: Record<string, unknown>
  readonly retryable: boolean

  constructor(payload: ComputeErrorPayload) {
    super(payload.message)
    this.name = "ComputeServiceError"
    this.code = payload.code
    this.details = payload.details
    this.retryable = payload.retryable
  }

  toJSON(): ComputeErrorPayload {
    return {
      code: this.code,
      details: this.details,
      message: this.message,
      retryable: this.retryable
    }
  }
}
