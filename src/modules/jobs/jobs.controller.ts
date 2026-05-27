import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { JobsService } from "./jobs.service"

/**
 * Public job APIs (PRD §5.7). Endpoints enforce project scope via
 * JobsService -> ProjectWorkspacePermissionService and never expose
 * service-to-service signatures, raw request payloads or compute internals.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get("jobs")
  @Auth()
  list(
    @Query("projectId") projectId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.jobsService.listForProject(projectId, user)
  }

  @Get("jobs/:jobId")
  @Auth()
  getById(
    @Param("jobId") jobId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.jobsService.getById(jobId, user)
  }

  @Get("jobs/:jobId/events")
  @Auth()
  listEvents(
    @Param("jobId") jobId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.jobsService.listEvents(jobId, user)
  }

  @Post("jobs/:jobId/cancel")
  @Auth()
  @HttpCode(202)
  cancel(
    @Param("jobId") jobId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.jobsService.cancel(jobId, user)
  }
}
