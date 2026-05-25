import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor
} from "@nestjs/common"
import { Injectable } from "@nestjs/common"
import type { Request, Response } from "express"
import { Observable } from "rxjs"
import { v4 as uuidv4 } from "uuid"

@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp()
    const request = http.getRequest<Request & { requestId?: string }>()
    const response = http.getResponse<Response>()
    const requestId = request.header("x-request-id") ?? uuidv4()

    request.requestId = requestId
    response.setHeader("x-request-id", requestId)

    return next.handle()
  }
}
