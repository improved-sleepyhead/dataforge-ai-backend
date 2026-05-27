import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectsModule } from "../projects/projects.module"
import { InternalJobEventsController } from "./internal-job-events.controller"
import { JobEventService } from "./job-event.service"
import { JobsController } from "./jobs.controller"
import { JobsService } from "./jobs.service"

@Module({
  imports: [PrismaModule, ProjectsModule],
  controllers: [JobsController, InternalJobEventsController],
  providers: [JobEventService, JobsService],
  exports: [JobEventService, JobsService]
})
export class JobsModule {}
