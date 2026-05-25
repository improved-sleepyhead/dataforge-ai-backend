import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UsePipes,
  ValidationPipe
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import { CreateOrganizationDto } from "./dto/create-organization.dto"
import { UpdateOrganizationDto } from "./dto/update-organization.dto"
import { OrganizationsService } from "./organizations.service"

@Controller("organizations")
@UsePipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true }))
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @Auth(GlobalRole.ADMIN)
  create(
    @Body() dto: CreateOrganizationDto,
    @CurrentUser("id") currentUserId: string
  ) {
    return this.organizationsService.create(dto, currentUserId)
  }

  @Get()
  @Auth()
  list(@CurrentUser("id") currentUserId: string) {
    return this.organizationsService.listForUser(currentUserId)
  }

  @Get(":id")
  @Auth()
  getById(@Param("id") id: string) {
    return this.organizationsService.getById(id)
  }

  @Patch(":id")
  @Auth(GlobalRole.ADMIN)
  update(@Param("id") id: string, @Body() dto: UpdateOrganizationDto) {
    return this.organizationsService.update(id, dto)
  }
}
