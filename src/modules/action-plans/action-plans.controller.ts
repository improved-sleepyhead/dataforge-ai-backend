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
import { PreviewActionPlanRequestDto } from "./dto/preview-action-plan.dto"

/**
 * ActionPlan APIs (PRD §5.8). Preview is the only writer in TASK-020 scope;
 * approval/execute/cancel land in TASK-022/TASK-023.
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
}
