import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { createHmac, timingSafeEqual } from "node:crypto"

interface ServiceSignedRequest {
  get(headerName: string): string | undefined
  method: string
  originalUrl?: string
  url: string
}

const DEFAULT_ALLOWED_SERVICE = "dataforgeai-ml-service"
const DEFAULT_FRESHNESS_SECONDS = 300

export const SERVICE_SIGNATURE_HEADERS = {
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

    if (!service || !requestId || !timestamp || !signature) {
      throw new UnauthorizedException(
        "Missing internal service signature headers"
      )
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
      method: request.method,
      path: request.originalUrl ?? request.url,
      requestId,
      secret,
      service,
      timestamp
    })

    if (!safeEqual(signature, expectedSignature)) {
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
  method: string
  path: string
  requestId: string
  secret: string
  service: string
  timestamp: string
}

export function createServiceSignature({
  method,
  path,
  requestId,
  secret,
  service,
  timestamp
}: CreateServiceSignatureInput): string {
  return createHmac("sha256", secret)
    .update(
      [service, timestamp, requestId, method.toUpperCase(), path].join("\n")
    )
    .digest("hex")
}

function safeEqual(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual, "hex")
  const expectedBuffer = Buffer.from(expected, "hex")

  if (actualBuffer.length !== expectedBuffer.length) return false

  return timingSafeEqual(actualBuffer, expectedBuffer)
}
