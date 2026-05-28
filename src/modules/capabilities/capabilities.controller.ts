import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { CapabilitiesService } from "./capabilities.service"

/**
 * Capabilities APIs (PRD section 5.3):
 *
 *   GET  /projects/:projectId/capabilities
 *   POST /projects/:projectId/capabilities/sync
 *
 * Sync is the only write path; it is gated through the capabilities:sync
 * permission inside CapabilitiesService.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class CapabilitiesController {
  constructor(private readonly capabilitiesService: CapabilitiesService) {}

  @Get("projects/:projectId/capabilities")
  @Auth()
  getLatest(
    @Param("projectId") projectId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.capabilitiesService.getLatestForProject(projectId, user)
  }

  @Post("projects/:projectId/capabilities/sync")
  @Auth()
  @HttpCode(202)
  sync(
    @Param("projectId") projectId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.capabilitiesService.syncForProject(projectId, user)
  }
}
