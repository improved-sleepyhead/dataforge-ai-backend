import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ArtifactsModule } from "../artifacts/artifacts.module"
import { ProjectsModule } from "../projects/projects.module"
import { InternalJobEventsController } from "./internal-job-events.controller"
import { JobBridgeIngestService } from "./job-bridge-ingest.service"
import { JobEventService } from "./job-event.service"
import { JobsController } from "./jobs.controller"
import { JobsService } from "./jobs.service"

@Module({
  imports: [PrismaModule, ProjectsModule, ArtifactsModule],
  controllers: [JobsController, InternalJobEventsController],
  providers: [JobBridgeIngestService, JobEventService, JobsService],
  exports: [JobBridgeIngestService, JobEventService, JobsService]
})
export class JobsModule {}
