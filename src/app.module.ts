import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"

import { configuration } from "./config/configuration"
import { validate } from "./config/validation"
import { ActionPlansModule } from "./modules/action-plans/action-plans.module"
import { ApprovalsModule } from "./modules/approvals/approvals.module"
import { AuditModule } from "./modules/audit/audit.module"
import { AuthModule } from "./modules/auth/auth.module"
import { ArtifactsModule } from "./modules/artifacts/artifacts.module"
import { CapabilitiesModule } from "./modules/capabilities/capabilities.module"
import { ComputeModule } from "./modules/compute/compute.module"
import { DatasetsModule } from "./modules/datasets/datasets.module"
import { ExportsModule } from "./modules/exports/exports.module"
import { HealthModule } from "./modules/health/health.module"
import { JobsModule } from "./modules/jobs/jobs.module"
import { OrganizationsModule } from "./modules/organizations/organizations.module"
import { ProjectsModule } from "./modules/projects/projects.module"
import { ReportsModule } from "./modules/reports/reports.module"
import { UploadSessionsModule } from "./modules/upload-sessions/upload-sessions.module"
import { UserModule } from "./modules/user/user.module"

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate
    }),
    AuthModule,
    UserModule,
    OrganizationsModule,
    ProjectsModule,
    DatasetsModule,
    ArtifactsModule,
    UploadSessionsModule,
    JobsModule,
    ComputeModule,
    ReportsModule,
    ActionPlansModule,
    ApprovalsModule,
    ExportsModule,
    AuditModule,
    CapabilitiesModule,
    HealthModule
  ]
})
export class AppModule {}
