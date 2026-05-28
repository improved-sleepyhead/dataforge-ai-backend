import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { ApprovalsService } from "./approvals.service"
import { ApprovalListQueryDto } from "./dto/approval-list-query.dto"
import { DecideApprovalRequestDto } from "./dto/decide-approval.dto"
import { RequestActionPlanApprovalDto } from "./dto/request-approval.dto"

/**
 * Approval APIs (PRD §3.6 / §5.9):
 *
 *   POST /action-plans/:actionPlanId/approval-requests
 *   GET  /approval-requests
 *   GET  /approval-requests/:approvalRequestId
 *   POST /approval-requests/:approvalRequestId/decisions
 *
 * The controller is HTTP-only — every workflow rule (state machine, RBAC
 * reviewer permission, append-only decisions, ActionPlan/configHash binding)
 * lives in ApprovalsService and ApprovalPolicyService.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Post("action-plans/:actionPlanId/approval-requests")
  @Auth()
  request(
    @Param("actionPlanId") actionPlanId: string,
    @Body() dto: RequestActionPlanApprovalDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.approvalsService.requestForActionPlan(actionPlanId, dto, user)
  }

  @Get("approval-requests")
  @Auth()
  list(
    @Query() query: ApprovalListQueryDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.approvalsService.list(query, user)
  }

  @Get("approval-requests/:approvalRequestId")
  @Auth()
  getById(
    @Param("approvalRequestId") approvalRequestId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.approvalsService.getById(approvalRequestId, user)
  }

  @Post("approval-requests/:approvalRequestId/decisions")
  @Auth()
  decide(
    @Param("approvalRequestId") approvalRequestId: string,
    @Body() dto: DecideApprovalRequestDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.approvalsService.decide(approvalRequestId, dto, user)
  }
}
