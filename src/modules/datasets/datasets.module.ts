import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectsModule } from "../projects/projects.module"
import { DatasetsController } from "./datasets.controller"
import { DatasetsService } from "./datasets.service"
import { DatasetVersionPolicyService } from "./policies/dataset-version-policy.service"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"

@Module({
  imports: [PrismaModule, ProjectsModule],
  controllers: [DatasetsController],
  providers: [
    DatasetsService,
    DatasetVersionPolicyService,
    DatasetWorkflowPermissionService
  ],
  exports: [
    DatasetsService,
    DatasetVersionPolicyService,
    DatasetWorkflowPermissionService
  ]
})
export class DatasetsModule {}
