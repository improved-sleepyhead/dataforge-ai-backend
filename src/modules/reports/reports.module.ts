import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { DatasetsModule } from "../datasets/datasets.module"
import { ProjectsModule } from "../projects/projects.module"
import { ReportSummaryCacheService } from "./report-summary-cache.service"
import { ReportsController } from "./reports.controller"
import { ReportsService } from "./reports.service"

@Module({
  imports: [PrismaModule, ProjectsModule, DatasetsModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportSummaryCacheService],
  exports: [ReportsService, ReportSummaryCacheService]
})
export class ReportsModule {}
