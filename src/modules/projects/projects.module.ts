import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectPolicyService } from "./policies/project-policy.service"
import { ProjectWorkspacePermissionService } from "./policies/project-workspace-permission.service"
import { ProjectsController } from "./projects.controller"
import { ProjectsService } from "./projects.service"

@Module({
  imports: [PrismaModule],
  controllers: [ProjectsController],
  providers: [
    ProjectsService,
    ProjectPolicyService,
    ProjectWorkspacePermissionService
  ],
  exports: [
    ProjectsService,
    ProjectPolicyService,
    ProjectWorkspacePermissionService
  ]
})
export class ProjectsModule {}
