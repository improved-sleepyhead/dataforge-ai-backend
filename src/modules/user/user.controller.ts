import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { Auth } from "src/common/decorators/auth.decorator"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import { UpdateUserDto } from "./dto/user.dto"
import { UserService } from "./user.service"

@Controller("users")
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get("me")
  @Auth()
  async getMe(@CurrentUser("id") id: string) {
    return this.userService.getById(id)
  }

  @Get("me/profile")
  @Auth()
  async getProfile(@CurrentUser("id") id: string) {
    return this.userService.getProfile(id)
  }

  @Get("dashboard")
  @Auth()
  async getDashboard(@CurrentUser("id") id: string) {
    return this.userService.getDashboard(id)
  }

  @Get(":id")
  @Auth(GlobalRole.ADMIN)
  async getById(@Param("id") id: string) {
    return this.userService.getById(id)
  }

  @Patch(":id")
  @Auth()
  async update(
    @Param("id") id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: CurrentUserPayload
  ) {
    if (id !== user.id && user.role !== GlobalRole.ADMIN) {
      throw new ForbiddenException("Forbidden")
    }
    return this.userService.update(id, dto)
  }

  @Delete(":id")
  @Auth(GlobalRole.ADMIN)
  @HttpCode(204)
  async delete(@Param("id") id: string) {
    return this.userService.delete(id)
  }
}
