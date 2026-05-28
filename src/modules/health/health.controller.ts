import { Controller, Get } from "@nestjs/common"

import { HealthService } from "./health.service"

/**
 * Health endpoints for Kubernetes liveness/readiness probes and a small
 * `/version` info endpoint (PRD section 12.3 / 14.3).
 *
 * Endpoints are intentionally NOT decorated with @Auth — they MUST be
 * reachable by Kubernetes probes and load balancers without a JWT.
 */
@Controller()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get("health/live")
  live() {
    return this.healthService.liveness()
  }

  @Get("health/ready")
  ready() {
    return this.healthService.readiness()
  }

  @Get("version")
  version() {
    return this.healthService.version()
  }
}
