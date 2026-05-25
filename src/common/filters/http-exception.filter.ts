import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common"
import { Catch, HttpException, HttpStatus } from "@nestjs/common"
import type { Request, Response } from "express"

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const request = ctx.getRequest<Request & { requestId?: string }>()
    const response = ctx.getResponse<Response>()
    const status: HttpStatus =
      exception instanceof HttpException
        ? (exception.getStatus() as HttpStatus)
        : HttpStatus.INTERNAL_SERVER_ERROR

    const message =
      exception instanceof Error ? exception.message : "Unexpected error"

    response.status(status).json({
      error: {
        code: this.toErrorCode(status),
        message,
        requestId: request.requestId,
        retryable: false
      }
    })
  }

  private toErrorCode(status: HttpStatus): string {
    if (status === HttpStatus.UNAUTHORIZED) return "UNAUTHORIZED"
    if (status === HttpStatus.FORBIDDEN) return "FORBIDDEN"
    if (status === HttpStatus.NOT_FOUND) return "NOT_FOUND"
    if (status === HttpStatus.CONFLICT) return "CONFLICT"
    if (status === HttpStatus.BAD_REQUEST) return "VALIDATION_ERROR"
    return "INTERNAL_ERROR"
  }
}
