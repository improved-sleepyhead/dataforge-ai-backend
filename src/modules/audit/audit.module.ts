import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectsModule } from "../projects/projects.module"
import { AuditController } from "./audit.controller"
import { AuditService } from "./audit.service"

/**
 * AuditModule owns the user-visible audit log surface. AuditService is the
 * canonical writer (other modules call appendUserAction / appendSystemAction)
 * and the read endpoint (PRD §17). The module re-exports AuditService so any
 * downstream module can inject it without importing a deeper boundary.
 */
@Module({
  imports: [PrismaModule, ProjectsModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService]
})
export class AuditModule {}
