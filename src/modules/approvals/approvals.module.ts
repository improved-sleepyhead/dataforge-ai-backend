import { Module } from "@nestjs/common"

import { PrismaModule } from "../../prisma/prisma.module"
import { ProjectsModule } from "../projects/projects.module"
import { ApprovalPolicyService } from "./approval-policy.service"
import { ApprovalsController } from "./approvals.controller"
import { ApprovalsService } from "./approvals.service"

/**
 * ApprovalsModule owns the approval workflow surface (PRD §3.6 / §5.9 / §8.4).
 *
 * It depends on ProjectsModule for ProjectWorkspacePermissionService and uses
 * the shared PrismaModule for ApprovalRequest/ApprovalDecision/ActionPlanRecord
 * persistence. ActionPlansModule is intentionally NOT imported here to avoid
 * a circular dependency: ApprovalsService updates the ActionPlanRecord row
 * directly through Prisma and uses the ActionPlanStatus enum re-exported from
 * the action-plans state machine.
 */
@Module({
  imports: [PrismaModule, ProjectsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalPolicyService],
  exports: [ApprovalsService, ApprovalPolicyService]
})
export class ApprovalsModule {}
