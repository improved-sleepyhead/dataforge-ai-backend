import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ArtifactsModule } from "../artifacts/artifacts.module"
import { ProjectsModule } from "../projects/projects.module"
import { UploadSessionsController } from "./upload-sessions.controller"
import { UploadSessionsService } from "./upload-sessions.service"

@Module({
  imports: [PrismaModule, ProjectsModule, ArtifactsModule],
  controllers: [UploadSessionsController],
  providers: [UploadSessionsService],
  exports: [UploadSessionsService]
})
export class UploadSessionsModule {}
