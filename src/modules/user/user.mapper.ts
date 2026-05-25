import { GlobalRole } from "src/common/constants/roles.constants"
import type { UserRecord } from "../../prisma/prisma.service"
import type { UserDto } from "./dto/user.dto"
import type { UserProfileDto } from "./dto/user-profile.dto"

export function mapUserToDto(user: UserRecord): UserDto {
  return {
    email: user.email,
    id: user.id,
    name: user.name,
    role: user.role as GlobalRole
  }
}

export function mapUserToProfileDto(
  user: UserRecord,
  projectsCount: number
): UserProfileDto {
  return {
    ...mapUserToDto(user),
    projectsCount
  }
}
