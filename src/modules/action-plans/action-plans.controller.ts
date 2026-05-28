import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { ActionPlansService } from "./action-plans.service"
import { ExecuteActionPlanDto } from "./dto/execute-action-plan.dto"
import { PreviewActionPlanRequestDto } from "./dto/preview-action-plan.dto"

/**
 * ActionPlan APIs (PRD §5.8).
 *   - preview (TASK-020): immutable ActionPlan record + linked artifact;
 *   - execute (TASK-022): signed APPLY_SELECTED_ACTIONS dispatch with
 *     approval context when required.
 *
 * Approval-request endpoints live in ApprovalsModule.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ActionPlansController {
  constructor(private readonly actionPlansService: ActionPlansService) {}

  @Post("dataset-versions/:versionId/action-plans/preview")
  @Auth()
  preview(
    @Param("versionId") versionId: string,
    @Body() dto: PreviewActionPlanRequestDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.actionPlansService.preview(versionId, dto, user)
  }

  @Get("action-plans/:actionPlanId")
  @Auth()
  getById(
    @Param("actionPlanId") actionPlanId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.actionPlansService.getById(actionPlanId, user)
  }

  @Post("action-plans/:actionPlanId/execute")
  @Auth()
  execute(
    @Param("actionPlanId") actionPlanId: string,
    @Body() dto: ExecuteActionPlanDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.actionPlansService.execute(actionPlanId, dto, user)
  }
}
