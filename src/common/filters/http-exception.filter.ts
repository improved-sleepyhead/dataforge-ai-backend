import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common"
import { Catch, HttpException, HttpStatus, Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import { AppError } from "../errors/app-error"
import { isKnownErrorCode, type ErrorCode } from "../errors/error-codes"
import { redactLogValue } from "../logging/log-redaction"

/**
 * Global error filter (PRD §5.2 / §9.4 / steering 04).
 *
 * Responsibilities:
 *
 *   1. Normalise every thrown error into a stable ErrorResponse:
 *        { error: { code, message, details?, requestId, retryable } }
 *      - Nest HttpException with a structured response object whose
 *        payload contains a `code` is honoured, including details.
 *      - AppError (raised by services that already know the stable code)
 *        is mapped through its own fields.
 *      - ComputeServiceError-shaped errors (those carrying a stable code
 *        and a `retryable` flag) are mapped without leaking their stack.
 *      - Anything else becomes INTERNAL_ERROR with a generic message.
 *
 *   2. Never expose stack traces, raw provider errors or internal Prisma
 *      messages to API clients.
 *
 *   3. Log unexpected errors with redacted message/details so logs do not
 *      contain raw PII / signed URL query strings.
 *
 *   4. Echo `requestId` from the request scope (filled by
 *      RequestIdInterceptor) so callers can correlate.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const request = ctx.getRequest<Request & { requestId?: string }>()
    const response = ctx.getResponse<Response>()
    const requestId = request.requestId

    const normalized = this.normalize(exception)

    if (normalized.statusCode >= 500) {
      // Log internal failures with a redacted summary - never the raw stack.
      this.logger.error(
        `Unhandled error on ${request.method} ${redactLogValue(
          request.originalUrl ?? request.url ?? ""
        )}: ${normalized.code}`
      )
    }

    response.status(normalized.statusCode).json({
      error: {
        code: normalized.code,
        details: normalized.details,
        message: normalized.message,
        requestId,
        retryable: normalized.retryable
      }
    })
  }

  private normalize(exception: unknown): {
    code: ErrorCode
    details?: Record<string, unknown>
    message: string
    retryable: boolean
    statusCode: number
  } {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus()
      const payload = exception.getResponse()
      if (typeof payload === "object" && payload !== null) {
        const candidate = payload as Record<string, unknown>
        const candidateCode: ErrorCode | undefined =
          typeof candidate.code === "string" && isKnownErrorCode(candidate.code)
            ? candidate.code
            : undefined
        const candidateMessage = this.extractMessage(
          candidate,
          exception.message
        )
        const candidateDetails =
          candidate.details && typeof candidate.details === "object"
            ? (candidate.details as Record<string, unknown>)
            : undefined
        const candidateRetryable =
          typeof candidate.retryable === "boolean" ? candidate.retryable : false
        const code: ErrorCode = candidateCode ?? this.codeForStatus(statusCode)
        return {
          code,
          details: candidateDetails,
          message: this.safeMessage(candidateMessage, statusCode),
          retryable: candidateRetryable,
          statusCode
        }
      }
      return {
        code: this.codeForStatus(statusCode),
        message: this.safeMessage(
          typeof payload === "string" ? payload : exception.message,
          statusCode
        ),
        retryable: false,
        statusCode
      }
    }

    if (exception instanceof AppError) {
      return {
        code: exception.code,
        details: exception.details,
        message: exception.message,
        retryable: exception.retryable,
        statusCode: this.statusForCode(exception.code)
      }
    }

    if (this.isComputeServiceErrorLike(exception)) {
      const candidate = exception as {
        code: string
        message: string
        retryable: boolean
      }
      return {
        code: isKnownErrorCode(candidate.code)
          ? candidate.code
          : "COMPUTE_SERVICE_UNAVAILABLE",
        message: candidate.message ?? "Compute service unavailable",
        retryable: Boolean(candidate.retryable),
        statusCode: HttpStatus.BAD_GATEWAY
      }
    }

    // Anything else: collapse to INTERNAL_ERROR with a generic message so the
    // raw provider/runtime error never reaches the client.
    return {
      code: "INTERNAL_ERROR",
      message: "Internal server error",
      retryable: false,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR
    }
  }

  private extractMessage(
    candidate: Record<string, unknown>,
    fallback: string
  ): string {
    if (typeof candidate.message === "string") return candidate.message
    if (Array.isArray(candidate.message)) {
      // class-validator returns string[] on validation errors.
      return (
        candidate.message.filter(item => typeof item === "string").join("; ") ||
        fallback
      )
    }
    return fallback
  }

  private safeMessage(raw: string, statusCode: number): string {
    if (statusCode >= 500) return "Internal server error"
    return redactLogValue(raw)
  }

  private codeForStatus(status: number): ErrorCode {
    const code = status
    if (code === (HttpStatus.UNAUTHORIZED as number)) return "UNAUTHORIZED"
    if (code === (HttpStatus.FORBIDDEN as number)) return "FORBIDDEN"
    if (code === (HttpStatus.NOT_FOUND as number)) return "NOT_FOUND"
    if (code === (HttpStatus.CONFLICT as number)) return "CONFLICT"
    if (code === (HttpStatus.BAD_REQUEST as number)) return "VALIDATION_ERROR"
    if (code === (HttpStatus.SERVICE_UNAVAILABLE as number))
      return "SERVICE_UNAVAILABLE"
    if (code === (HttpStatus.TOO_MANY_REQUESTS as number))
      return "TOO_MANY_REQUESTS"
    return "INTERNAL_ERROR"
  }

  private statusForCode(code: ErrorCode): number {
    switch (code as string) {
      case "UNAUTHORIZED":
        return HttpStatus.UNAUTHORIZED
      case "FORBIDDEN":
        return HttpStatus.FORBIDDEN
      case "NOT_FOUND":
        return HttpStatus.NOT_FOUND
      case "VALIDATION_ERROR":
        return HttpStatus.BAD_REQUEST
      case "CONFLICT":
        return HttpStatus.CONFLICT
      case "SERVICE_UNAVAILABLE":
        return HttpStatus.SERVICE_UNAVAILABLE
      case "TOO_MANY_REQUESTS":
        return HttpStatus.TOO_MANY_REQUESTS
      default:
        return HttpStatus.INTERNAL_SERVER_ERROR
    }
  }

  private isComputeServiceErrorLike(value: unknown): boolean {
    return (
      typeof value === "object" &&
      value !== null &&
      "name" in value &&
      (value as { name?: string }).name === "ComputeServiceError"
    )
  }
}
