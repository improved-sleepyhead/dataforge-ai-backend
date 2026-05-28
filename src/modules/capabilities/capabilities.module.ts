import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ComputeModule } from "../compute/compute.module"
import { ProjectsModule } from "../projects/projects.module"
import { CapabilitiesController } from "./capabilities.controller"
import { CapabilitiesService } from "./capabilities.service"

/**
 * CapabilitiesModule caches the Python ML Service capability snapshot for
 * each project. It depends on ComputeModule for the signed outbound call to
 * /internal/capabilities and on ProjectsModule for permission checks.
 */
@Module({
  imports: [PrismaModule, ProjectsModule, ComputeModule],
  controllers: [CapabilitiesController],
  providers: [CapabilitiesService],
  exports: [CapabilitiesService]
})
export class CapabilitiesModule {}
