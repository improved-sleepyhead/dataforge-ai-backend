import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ArtifactsModule } from "../artifacts/artifacts.module"
import { ComputeModule } from "../compute/compute.module"
import { DatasetsModule } from "../datasets/datasets.module"
import { JobsModule } from "../jobs/jobs.module"
import { ProjectsModule } from "../projects/projects.module"
import { ExportPolicyService } from "./export-policy.service"
import { ExportsController } from "./exports.controller"
import { ExportsService } from "./exports.service"

/**
 * ExportsModule owns export package registration and signed-access surface
 * (PRD §3.9 / §5.11). It depends on ProjectsModule for permission checks,
 * DatasetsModule for the dataset workflow gate, JobsModule for PlatformJob
 * orchestration, ComputeModule for the signed export dispatch and
 * ArtifactsModule (re-exported SignedUrlService) for download URL issuance.
 */
@Module({
  imports: [
    PrismaModule,
    ProjectsModule,
    DatasetsModule,
    JobsModule,
    ComputeModule,
    ArtifactsModule
  ],
  controllers: [ExportsController],
  providers: [ExportsService, ExportPolicyService],
  exports: [ExportsService, ExportPolicyService]
})
export class ExportsModule {}
