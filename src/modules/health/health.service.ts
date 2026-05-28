import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { PrismaService } from "../../prisma/prisma.service"

export interface LivenessDto {
  status: "ok"
  uptimeSeconds: number
}

export interface ReadinessCheckDto {
  durationMs: number
  name: string
  status: "ok" | "fail"
}

export interface ReadinessDto {
  status: "ready" | "unready"
  checks: ReadinessCheckDto[]
}

export interface VersionDto {
  apiPrefix: string
  appVersion: string
  contractVersion: string
  gitSha: null | string
  startedAtIso: string
}

/**
 * HealthService backs GET /health/live, GET /health/ready and GET /version
 * (PRD section 12.3 / steering "backend-container-k8s-readiness").
 *
 * `live` is process-only: it returns 200 as long as the Node process is up
 * and responding. It MUST NOT touch the database so a temporary DB outage
 * does not cause Kubernetes to restart the pod.
 *
 * `ready` checks every dependency Kubernetes uses to gate traffic:
 *   - PostgreSQL connectivity via Prisma `SELECT 1`.
 *
 * Object storage and compute can be added per-environment later via the
 * optional `extraReadinessChecks` injection token; the service is
 * intentionally extensible without forcing a code change in MVP.
 */
@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name)
  private readonly startedAtIso = new Date().toISOString()

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(EXTRA_READINESS_CHECKS)
    private readonly extraReadinessChecks: ReadinessProbe[] | null = null
  ) {}

  liveness(): LivenessDto {
    return {
      status: "ok",
      uptimeSeconds: Math.round(process.uptime())
    }
  }

  async readiness(): Promise<ReadinessDto> {
    const checks: ReadinessCheckDto[] = []
    const dbCheck = await this.runProbe(
      "postgres",
      () => this.prisma.$queryRaw`SELECT 1`
    )
    checks.push(dbCheck)

    if (this.extraReadinessChecks) {
      for (const probe of this.extraReadinessChecks) {
        checks.push(
          await this.runProbe(probe.name, () => probe.check(this.configService))
        )
      }
    }

    const ready = checks.every(check => check.status === "ok")
    if (!ready) {
      // Surface a structured 503 so the global error filter renders the
      // canonical ErrorResponse and the message stays redacted.
      throw new ServiceUnavailableException({
        code: "SERVICE_UNAVAILABLE",
        details: { checks },
        message: "One or more readiness checks failed."
      })
    }
    return { checks, status: "ready" }
  }

  version(): VersionDto {
    return {
      apiPrefix: this.configService.get<string>("app.apiPrefix") ?? "api/v1",
      appVersion: process.env.APP_VERSION ?? "0.0.0-dev",
      contractVersion: process.env.CONTRACT_VERSION ?? "v1",
      gitSha: process.env.GIT_SHA ?? null,
      startedAtIso: this.startedAtIso
    }
  }

  private async runProbe(
    name: string,
    fn: () => Promise<unknown>
  ): Promise<ReadinessCheckDto> {
    const startedAt = Date.now()
    try {
      await fn()
      return {
        durationMs: Date.now() - startedAt,
        name,
        status: "ok"
      }
    } catch (error) {
      this.logger.warn(
        `Readiness probe ${name} failed: ${error instanceof Error ? error.name : "unknown"}`
      )
      return {
        durationMs: Date.now() - startedAt,
        name,
        status: "fail"
      }
    }
  }
}

export interface ReadinessProbe {
  check(config: ConfigService): Promise<unknown>
  name: string
}

export const EXTRA_READINESS_CHECKS = Symbol("EXTRA_READINESS_CHECKS")
