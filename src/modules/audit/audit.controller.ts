import {
  Controller,
  Get,
  Param,
  Query,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { AuditService } from "./audit.service"
import { AuditEventListQueryDto } from "./dto/audit-event-list-query.dto"

/**
 * Audit APIs (PRD §5 / §17):
 *
 *   GET /projects/:projectId/audit-events
 *
 * Scoped through audit:read_project permission. Outsiders receive 404.
 */
@Controller()
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get("projects/:projectId/audit-events")
  @Auth()
  list(
    @Param("projectId") projectId: string,
    @Query() query: AuditEventListQueryDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.auditService.listForProject(projectId, query, user)
  }
}
