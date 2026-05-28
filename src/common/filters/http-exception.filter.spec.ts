import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException
} from "@nestjs/common"

import { AppError } from "../errors/app-error"
import { HttpExceptionFilter } from "./http-exception.filter"

interface FakeResponse {
  body?: unknown
  setHeader: jest.Mock
  status: jest.Mock
  json: jest.Mock
  statusCode: number
}

function buildHost(request: Record<string, unknown> = {}): {
  host: ArgumentsHost
  response: FakeResponse
} {
  const response: FakeResponse = {
    statusCode: 0,
    json: jest.fn(),
    setHeader: jest.fn(),
    status: jest.fn().mockImplementation(function (
      this: FakeResponse,
      status: number
    ) {
      this.statusCode = status
      return this
    })
  }
  response.json.mockImplementation(function (
    this: FakeResponse,
    body: unknown
  ) {
    this.body = body
    return this
  })
  const host: ArgumentsHost = {
    switchToHttp: () => ({
      getRequest: () => ({
        method: "POST",
        originalUrl: "/api/v1/projects",
        requestId: "req_test_1",
        ...request
      }),
      getResponse: () => response
    })
  } as unknown as ArgumentsHost
  return { host, response }
}

function getBody(response: FakeResponse): {
  error: {
    code: string
    details?: Record<string, unknown>
    message: string
    requestId?: string
    retryable: boolean
  }
} {
  return response.body as never
}

describe("HttpExceptionFilter", () => {
  let filter: HttpExceptionFilter

  beforeEach(() => {
    filter = new HttpExceptionFilter()
  })

  it("returns stable ErrorResponse shape with requestId for HTTP 401/403/404/409/400", () => {
    const cases: {
      exception: () => unknown
      expectedCode: string
      expectedStatus: number
    }[] = [
      {
        exception: () => new UnauthorizedException(),
        expectedCode: "UNAUTHORIZED",
        expectedStatus: HttpStatus.UNAUTHORIZED
      },
      {
        exception: () => new ForbiddenException(),
        expectedCode: "FORBIDDEN",
        expectedStatus: HttpStatus.FORBIDDEN
      },
      {
        exception: () => new NotFoundException(),
        expectedCode: "NOT_FOUND",
        expectedStatus: HttpStatus.NOT_FOUND
      },
      {
        exception: () => new ConflictException(),
        expectedCode: "CONFLICT",
        expectedStatus: HttpStatus.CONFLICT
      },
      {
        exception: () => new BadRequestException(),
        expectedCode: "VALIDATION_ERROR",
        expectedStatus: HttpStatus.BAD_REQUEST
      }
    ]
    for (const { exception, expectedCode, expectedStatus } of cases) {
      const { host, response } = buildHost()
      filter.catch(exception(), host)
      expect(response.statusCode).toBe(expectedStatus)
      const body = getBody(response)
      expect(body.error.code).toBe(expectedCode)
      expect(body.error.requestId).toBe("req_test_1")
      expect(body.error.retryable).toBe(false)
    }
  })

  it("maps ServiceUnavailableException to stable SERVICE_UNAVAILABLE code", () => {
    const { host, response } = buildHost()
    filter.catch(
      new ServiceUnavailableException({
        code: "SERVICE_UNAVAILABLE",
        details: { checks: [{ name: "postgres", status: "fail" }] },
        message: "One or more readiness checks failed."
      }),
      host
    )
    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE)
    const body = getBody(response)
    expect(body.error.code).toBe("SERVICE_UNAVAILABLE")
    expect(body.error.details).toEqual({
      checks: [{ name: "postgres", status: "fail" }]
    })
  })

  it("honours structured HttpException response with stable code and details", () => {
    const { host, response } = buildHost()
    filter.catch(
      new ConflictException({
        code: "DATASET_VERSION_STATE_CONFLICT",
        details: { from: "RAW", to: "TRAINING_READY" },
        message:
          "DatasetVersion transition RAW -> TRAINING_READY is not allowed"
      }),
      host
    )
    expect(response.statusCode).toBe(HttpStatus.CONFLICT)
    const body = getBody(response)
    expect(body.error.code).toBe("DATASET_VERSION_STATE_CONFLICT")
    expect(body.error.details).toEqual({ from: "RAW", to: "TRAINING_READY" })
    expect(body.error.message).toContain("RAW -> TRAINING_READY")
  })

  it("collects class-validator string[] messages into a single message string", () => {
    const { host, response } = buildHost()
    filter.catch(
      new BadRequestException({
        message: ["selectedRecommendationIds must contain at least 1 element"],
        statusCode: 400
      }),
      host
    )
    const body = getBody(response)
    expect(body.error.code).toBe("VALIDATION_ERROR")
    expect(body.error.message).toContain("selectedRecommendationIds")
  })

  it("maps AppError to its declared code and HTTP status", () => {
    const { host, response } = buildHost()
    filter.catch(
      new AppError({
        code: "UPLOAD_SESSION_EXPIRED",
        message: "Upload session expired"
      }),
      host
    )
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    const body = getBody(response)
    expect(body.error.code).toBe("UPLOAD_SESSION_EXPIRED")
    expect(body.error.retryable).toBe(false)
  })

  it("AppError with FORBIDDEN/CONFLICT codes is mapped to the matching HTTP status", () => {
    const { host: hostA, response: respA } = buildHost()
    filter.catch(
      new AppError({ code: "FORBIDDEN", message: "Forbidden" }),
      hostA
    )
    expect(respA.statusCode).toBe(HttpStatus.FORBIDDEN)

    const { host: hostC, response: respC } = buildHost()
    filter.catch(new AppError({ code: "CONFLICT", message: "Conflict" }), hostC)
    expect(respC.statusCode).toBe(HttpStatus.CONFLICT)
  })

  it("ComputeServiceError-shaped exception maps to BAD_GATEWAY with retryable", () => {
    const { host, response } = buildHost()
    const error = Object.assign(new Error("upstream"), {
      code: "COMPUTE_SERVICE_UNAVAILABLE",
      name: "ComputeServiceError",
      retryable: true
    })
    filter.catch(error, host)
    expect(response.statusCode).toBe(HttpStatus.BAD_GATEWAY)
    const body = getBody(response)
    expect(body.error.code).toBe("COMPUTE_SERVICE_UNAVAILABLE")
    expect(body.error.retryable).toBe(true)
  })

  it("collapses unknown errors to INTERNAL_ERROR without leaking stack trace", () => {
    const { host, response } = buildHost()
    const exception = new Error("DB connection refused at /home/secret/path")
    Object.assign(exception, {
      stack: "Error: secret\n    at /private/internal/path.ts:99:1"
    })
    filter.catch(exception, host)
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    const body = getBody(response)
    expect(body.error.code).toBe("INTERNAL_ERROR")
    expect(body.error.message).toBe("Internal server error")
    expect(JSON.stringify(body)).not.toContain("/home/secret/path")
    expect(JSON.stringify(body)).not.toContain("DB connection refused")
  })

  it("redacts URL query strings in user-visible messages (signed URL leak shape)", () => {
    const { host, response } = buildHost()
    filter.catch(
      new BadRequestException(
        "Bad redirect to https://bucket.s3/object?token=secret"
      ),
      host
    )
    const body = getBody(response)
    expect(body.error.code).toBe("VALIDATION_ERROR")
    expect(body.error.message).toContain("[redacted-url]")
    expect(body.error.message).not.toContain("token=secret")
  })

  it("defaults retryable=false when not specified", () => {
    const { host, response } = buildHost()
    filter.catch(
      new ConflictException({ code: "JOB_TERMINAL", message: "x" }),
      host
    )
    const body = getBody(response)
    expect(body.error.retryable).toBe(false)
  })

  it("does not include stack trace in any case", () => {
    for (const exception of [
      new Error("kaboom"),
      new BadRequestException("oops"),
      new AppError({ code: "INTERNAL_ERROR", message: "bad" })
    ]) {
      const { host, response } = buildHost()
      filter.catch(exception, host)
      const body = getBody(response)
      expect(body).not.toHaveProperty("stack")
      expect(JSON.stringify(body)).not.toMatch(/at\s+.+\.(ts|js):\d+/)
    }
  })
})
