import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ArtifactsModule } from "../artifacts/artifacts.module"
import { ComputeModule } from "../compute/compute.module"
import { DatasetsModule } from "../datasets/datasets.module"
import { JobsModule } from "../jobs/jobs.module"
import { ProjectsModule } from "../projects/projects.module"
import { ActionPlanPolicyService } from "./action-plan-policy.service"
import { ActionPlansController } from "./action-plans.controller"
import { ActionPlansService } from "./action-plans.service"

@Module({
  imports: [
    PrismaModule,
    ProjectsModule,
    DatasetsModule,
    ArtifactsModule,
    JobsModule,
    ComputeModule
  ],
  controllers: [ActionPlansController],
  providers: [ActionPlansService, ActionPlanPolicyService],
  exports: [ActionPlansService, ActionPlanPolicyService]
})
export class ActionPlansModule {}
