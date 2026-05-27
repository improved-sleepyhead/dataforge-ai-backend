import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"
import { CreateProjectDto } from "./dto/create-project.dto"
import { ProjectListQueryDto } from "./dto/project-list-query.dto"
import { UpdateProjectDto } from "./dto/update-project.dto"
import { ProjectPolicyService } from "./policies/project-policy.service"
import { ProjectsService } from "./projects.service"

@Controller("projects")
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class ProjectsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly projectPolicyService: ProjectPolicyService
  ) {}

  @Post()
  @Auth(GlobalRole.ADMIN)
  create(
    @Body() dto: CreateProjectDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.projectsService.create(dto, user)
  }

  @Get()
  @Auth()
  list(
    @CurrentUser("id") currentUserId: string,
    @Query() query: ProjectListQueryDto
  ) {
    return this.projectsService.listForUser(currentUserId, query)
  }

  @Get(":id")
  @Auth()
  getById(@Param("id") id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.projectsService.getById(id, user)
  }

  @Patch(":id")
  @Auth(GlobalRole.ADMIN)
  update(
    @Param("id") id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.projectsService.update(id, dto, user)
  }

  @Get(":id/policy")
  @Auth()
  async getPolicy(
    @Param("id") id: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    await this.projectsService.getById(id, user)
    return this.projectPolicyService.getPolicy(id)
  }
}
