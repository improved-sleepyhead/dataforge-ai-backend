import { ForbiddenException, UnauthorizedException } from "@nestjs/common"
import type { ConfigService } from "@nestjs/config"
import type { ExecutionContext } from "@nestjs/common"
import type { Reflector } from "@nestjs/core"

import { GlobalRole } from "../constants/roles.constants"
import { ROLES_KEY } from "../decorators/auth.decorator"
import type { CurrentUserPayload } from "../types/current-user.type"
import { RolesGuard } from "./roles.guard"
import {
  createBodyHash,
  createServiceSignature,
  SERVICE_SIGNATURE_HEADERS,
  ServiceSignatureGuard
} from "./service-signature.guard"

interface HeaderBackedRequest {
  body?: unknown
  headers: Record<string, string | undefined>
  method: string
  originalUrl: string
  url: string
  get(headerName: string): string | undefined
}

function createHttpContext(request: HeaderBackedRequest): ExecutionContext {
  return {
    getClass: () => class TestController {},
    getHandler: () => function testHandler() {},
    switchToHttp: () => ({
      getRequest: () => request
    })
  } as unknown as ExecutionContext
}

function createReflector(requiredRoles: GlobalRole[]): Reflector {
  return {
    getAllAndOverride: jest.fn((key: string) =>
      key === ROLES_KEY ? requiredRoles : undefined
    )
  } as unknown as Reflector
}

function createConfig(values: Record<string, string | number | undefined>) {
  return {
    get: jest.fn(
      (key: string, defaultValue?: string | number) =>
        values[key] ?? defaultValue
    )
  } as unknown as ConfigService
}

function createSignedRequest(
  overrides: Partial<HeaderBackedRequest> = {}
): HeaderBackedRequest {
  const secret = "internal-test-secret"
  const service = "dataforgeai-ml-service"
  const timestamp = new Date().toISOString()
  const requestId = "req_test_1"
  const method = overrides.method ?? "POST"
  const originalUrl = overrides.originalUrl ?? "/internal/jobs/job_1/events"
  const body = overrides.body ?? { stage: "RUNNING", status: "RUNNING" }
  const bodyHash = createBodyHash(body)
  const signature = createServiceSignature({
    bodyHash,
    method,
    path: originalUrl,
    requestId,
    secret,
    service,
    timestamp
  })
  const headers: Record<string, string | undefined> = {
    [SERVICE_SIGNATURE_HEADERS.bodyHash]: bodyHash,
    [SERVICE_SIGNATURE_HEADERS.requestId]: requestId,
    [SERVICE_SIGNATURE_HEADERS.service]: service,
    [SERVICE_SIGNATURE_HEADERS.signature]: signature,
    [SERVICE_SIGNATURE_HEADERS.timestamp]: timestamp
  }
  const finalHeaders = overrides.headers ?? headers

  return {
    body,
    headers: finalHeaders,
    method,
    originalUrl,
    get: (headerName: string) => finalHeaders[headerName.toLowerCase()],
    url: originalUrl,
    ...overrides
  }
}

describe("RolesGuard", () => {
  it("allows matching role from current user context", () => {
    const guard = new RolesGuard(createReflector([GlobalRole.ML_ENGINEER]))
    const user: CurrentUserPayload = {
      id: "user_1",
      role: GlobalRole.ML_ENGINEER
    }
    const context = {
      getClass: () => class TestController {},
      getHandler: () => function testHandler() {},
      switchToHttp: () => ({ getRequest: () => ({ user }) })
    } as unknown as ExecutionContext

    expect(guard.canActivate(context)).toBe(true)
  })

  it("rejects insufficient user role", () => {
    const guard = new RolesGuard(createReflector([GlobalRole.ADMIN]))
    const user: CurrentUserPayload = {
      id: "user_1",
      role: GlobalRole.VIEWER
    }
    const context = {
      getClass: () => class TestController {},
      getHandler: () => function testHandler() {},
      switchToHttp: () => ({ getRequest: () => ({ user }) })
    } as unknown as ExecutionContext

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException)
  })
})

describe("ServiceSignatureGuard", () => {
  const config = createConfig({
    INTERNAL_STATUS_BRIDGE_SERVICE_NAME: "dataforgeai-ml-service",
    INTERNAL_STATUS_BRIDGE_SIGNING_SECRET: "internal-test-secret",
    INTERNAL_STATUS_BRIDGE_SIGNATURE_TTL_SECONDS: 300
  })

  it("allows a valid service signature without user JWT", () => {
    const guard = new ServiceSignatureGuard(config)
    const context = createHttpContext(createSignedRequest())

    expect(guard.canActivate(context)).toBe(true)
  })

  it("rejects missing service signature headers", () => {
    const guard = new ServiceSignatureGuard(config)
    const request = createSignedRequest({ headers: {} })
    const context = createHttpContext(request)

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException)
  })

  it("rejects tampered body with otherwise valid signature headers", () => {
    const guard = new ServiceSignatureGuard(config)
    const request = createSignedRequest()
    request.body = { stage: "RUNNING", status: "COMPLETED" }

    expect(() => guard.canActivate(createHttpContext(request))).toThrow(
      UnauthorizedException
    )
  })

  it("rejects stale service signatures", () => {
    const secret = "internal-test-secret"
    const service = "dataforgeai-ml-service"
    const timestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const requestId = "req_stale_1"
    const method = "POST"
    const originalUrl = "/internal/jobs/job_1/events"
    const body = { stage: "RUNNING", status: "RUNNING" }
    const bodyHash = createBodyHash(body)
    const signature = createServiceSignature({
      bodyHash,
      method,
      path: originalUrl,
      requestId,
      secret,
      service,
      timestamp
    })
    const headers: Record<string, string> = {
      [SERVICE_SIGNATURE_HEADERS.bodyHash]: bodyHash,
      [SERVICE_SIGNATURE_HEADERS.requestId]: requestId,
      [SERVICE_SIGNATURE_HEADERS.service]: service,
      [SERVICE_SIGNATURE_HEADERS.signature]: signature,
      [SERVICE_SIGNATURE_HEADERS.timestamp]: timestamp
    }
    const request: HeaderBackedRequest = {
      body,
      headers,
      method,
      originalUrl,
      get: (headerName: string) => headers[headerName.toLowerCase()],
      url: originalUrl
    }
    const guard = new ServiceSignatureGuard(config)

    expect(() => guard.canActivate(createHttpContext(request))).toThrow(
      UnauthorizedException
    )
  })
})
