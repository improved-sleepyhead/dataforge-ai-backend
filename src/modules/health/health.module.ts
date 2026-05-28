import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { HealthController } from "./health.controller"
import { HealthService } from "./health.service"

/**
 * HealthModule exposes /health/live, /health/ready and /version. It depends
 * on PrismaModule for the readiness probe and otherwise has no module-level
 * dependencies — Kubernetes must be able to hit the endpoints even when
 * downstream services (compute, object storage) are temporarily unavailable.
 */
@Module({
  imports: [PrismaModule],
  controllers: [HealthController],
  providers: [HealthService],
  exports: [HealthService]
})
export class HealthModule {}
