import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"

interface ServiceSignedRequest {
  body?: unknown
  get(headerName: string): string | undefined
  method: string
  originalUrl?: string
  url: string
}

const DEFAULT_ALLOWED_SERVICE = "dataforgeai-ml-service"
const DEFAULT_FRESHNESS_SECONDS = 300

export const SERVICE_SIGNATURE_HEADERS = {
  bodyHash: "x-dataforge-body-sha256",
  organizationId: "x-dataforge-organization-id",
  projectId: "x-dataforge-project-id",
  requestId: "x-dataforge-request-id",
  service: "x-dataforge-service",
  signature: "x-dataforge-signature",
  timestamp: "x-dataforge-timestamp"
} as const

@Injectable()
export class ServiceSignatureGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<ServiceSignedRequest>()

    const secret = this.configService.get<string>(
      "INTERNAL_STATUS_BRIDGE_SIGNING_SECRET"
    )
    if (!secret || secret.trim().length === 0) {
      throw new UnauthorizedException(
        "Internal service signature is not configured"
      )
    }

    const service = request.get(SERVICE_SIGNATURE_HEADERS.service)
    const requestId = request.get(SERVICE_SIGNATURE_HEADERS.requestId)
    const timestamp = request.get(SERVICE_SIGNATURE_HEADERS.timestamp)
    const signature = request.get(SERVICE_SIGNATURE_HEADERS.signature)
    const bodyHash = request.get(SERVICE_SIGNATURE_HEADERS.bodyHash)
    const organizationId = request.get(SERVICE_SIGNATURE_HEADERS.organizationId)
    const projectId = request.get(SERVICE_SIGNATURE_HEADERS.projectId)

    if (!service || !requestId || !timestamp || !signature || !bodyHash) {
      throw new UnauthorizedException(
        "Missing internal service signature headers"
      )
    }

    const actualBodyHash = createBodyHash(request.body)
    if (!safeEqualHex(bodyHash, actualBodyHash)) {
      throw new UnauthorizedException("Invalid internal service body hash")
    }

    const allowedService = this.configService.get<string>(
      "INTERNAL_STATUS_BRIDGE_SERVICE_NAME",
      DEFAULT_ALLOWED_SERVICE
    )
    if (service !== allowedService) {
      throw new UnauthorizedException("Invalid internal service identity")
    }

    if (!this.isFreshTimestamp(timestamp)) {
      throw new UnauthorizedException("Stale internal service signature")
    }

    const expectedSignature = createServiceSignature({
      bodyHash,
      method: request.method,
      organizationId,
      path: request.originalUrl ?? request.url,
      projectId,
      requestId,
      secret,
      service,
      timestamp
    })

    if (!safeEqualHex(signature, expectedSignature)) {
      throw new UnauthorizedException("Invalid internal service signature")
    }

    return true
  }

  private isFreshTimestamp(timestamp: string): boolean {
    const parsed = Date.parse(timestamp)
    if (Number.isNaN(parsed)) return false

    const freshnessSeconds = this.configService.get<number>(
      "INTERNAL_STATUS_BRIDGE_SIGNATURE_TTL_SECONDS",
      DEFAULT_FRESHNESS_SECONDS
    )
    const ageMs = Math.abs(Date.now() - parsed)

    return ageMs <= freshnessSeconds * 1000
  }
}

export interface CreateServiceSignatureInput {
  bodyHash?: string
  method: string
  organizationId?: string
  path: string
  projectId?: string
  requestId: string
  secret: string
  service: string
  timestamp: string
}

export function createServiceSignature({
  bodyHash,
  method,
  organizationId,
  path,
  projectId,
  requestId,
  secret,
  service,
  timestamp
}: CreateServiceSignatureInput): string {
  return createHmac("sha256", secret)
    .update(
      [
        service,
        timestamp,
        requestId,
        method.toUpperCase(),
        path,
        bodyHash ?? createBodyHash(undefined),
        organizationId ?? "",
        projectId ?? ""
      ].join("\n")
    )
    .digest("hex")
}

export function createBodyHash(body: unknown): string {
  return createHash("sha256").update(stableStringify(body)).digest("hex")
}

function stableStringify(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(item => stableStringify(item)).join(",")}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort((a, b) => a.localeCompare(b))
    .map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`
}

function safeEqualHex(actual: string, expected: string): boolean {
  if (!/^[a-f0-9]+$/i.test(actual) || !/^[a-f0-9]+$/i.test(expected)) {
    return false
  }
  const actualBuffer = Buffer.from(actual, "hex")
  const expectedBuffer = Buffer.from(expected, "hex")

  if (actualBuffer.length !== expectedBuffer.length) return false

  return timingSafeEqual(actualBuffer, expectedBuffer)
}
