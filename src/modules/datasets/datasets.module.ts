import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ComputeModule } from "../compute/compute.module"
import { JobsModule } from "../jobs/jobs.module"
import { ProjectsModule } from "../projects/projects.module"
import { AnalyzeService } from "./analyze.service"
import { DatasetVersionActionsService } from "./dataset-version-actions.service"
import { DatasetVersionLifecycleService } from "./dataset-version-lifecycle.service"
import { DatasetsController } from "./datasets.controller"
import { DatasetsService } from "./datasets.service"
import { DatasetVersionPolicyService } from "./policies/dataset-version-policy.service"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"

@Module({
  imports: [PrismaModule, ProjectsModule, JobsModule, ComputeModule],
  controllers: [DatasetsController],
  providers: [
    AnalyzeService,
    DatasetsService,
    DatasetVersionActionsService,
    DatasetVersionLifecycleService,
    DatasetVersionPolicyService,
    DatasetWorkflowPermissionService
  ],
  exports: [
    AnalyzeService,
    DatasetsService,
    DatasetVersionActionsService,
    DatasetVersionLifecycleService,
    DatasetVersionPolicyService,
    DatasetWorkflowPermissionService
  ]
})
export class DatasetsModule {}
