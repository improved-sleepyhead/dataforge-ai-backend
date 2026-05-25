import type { ErrorCode } from "./error-codes"

export interface AppErrorOptions {
  code: ErrorCode
  details?: Record<string, unknown>
  message: string
  retryable?: boolean
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly details?: Record<string, unknown>
  readonly retryable: boolean

  constructor(options: AppErrorOptions) {
    super(options.message)
    this.code = options.code
    this.details = options.details
    this.retryable = options.retryable ?? false
  }
}
