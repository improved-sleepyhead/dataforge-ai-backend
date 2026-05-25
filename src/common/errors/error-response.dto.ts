import type { ErrorCode } from "./error-codes"

export class ErrorResponseBodyDto {
  code: ErrorCode
  details?: Record<string, unknown>
  message: string
  requestId?: string
  retryable: boolean
}

export class ErrorResponseDto {
  error: ErrorResponseBodyDto
}
