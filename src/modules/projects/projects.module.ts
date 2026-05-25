import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectPolicyService } from "./policies/project-policy.service"
import { ProjectsController } from "./projects.controller"
import { ProjectsService } from "./projects.service"

@Module({
  imports: [PrismaModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectPolicyService],
  exports: [ProjectsService, ProjectPolicyService]
})
export class ProjectsModule {}
