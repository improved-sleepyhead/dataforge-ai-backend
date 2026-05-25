import { Injectable, NotFoundException } from "@nestjs/common"
import { GlobalRole as PrismaGlobalRole } from "@prisma/client"
import { hash } from "argon2"

import { PrismaService, type UserRecord } from "../../prisma/prisma.service"
import { CreateUserDto, UpdateUserDto } from "./dto/user.dto"
import type { UserDto } from "./dto/user.dto"
import type { UserProfileDto } from "./dto/user-profile.dto"
import { mapUserToDto, mapUserToProfileDto } from "./user.mapper"

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}

  async getById(id: string): Promise<UserDto> {
    const user = await this.getUserRecordById(id)

    return mapUserToDto(user)
  }

  async getUserRecordById(id: string): Promise<UserRecord> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        projectsCreated: { select: { id: true, name: true } }
      }
    })

    if (!user) throw new NotFoundException("Пользователь не найден")
    return user
  }

  async getByEmail(email: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({
      where: { email }
    })
  }

  async getProfile(userId: string): Promise<UserProfileDto> {
    const [user, projectsCount] = await Promise.all([
      this.getUserRecordById(userId),
      this.countProjectMemberships(userId)
    ])

    return mapUserToProfileDto(user, projectsCount)
  }

  async getDashboard(userId: string): Promise<UserProfileDto> {
    return this.getProfile(userId)
  }

  async create(dto: CreateUserDto): Promise<UserDto> {
    const hashedPassword = await hash(dto.password)

    const user = await this.prisma.user.create({
      data: {
        ...dto,
        password: hashedPassword
      }
    })

    return mapUserToDto(user)
  }

  async update(id: string, dto: UpdateUserDto): Promise<UserDto> {
    const data: {
      email?: string
      name?: string
      password?: string
      role?: PrismaGlobalRole
    } = {
      email: dto.email,
      name: dto.name,
      role: dto.role as PrismaGlobalRole | undefined
    }

    if (dto.password) {
      data.password = await hash(dto.password)
    }

    await this.getUserRecordById(id)

    const user = await this.prisma.user.update({
      where: { id },
      data
    })

    return mapUserToDto(user)
  }

  async delete(id: string): Promise<void> {
    await this.getUserRecordById(id)
    await this.prisma.user.delete({
      where: { id }
    })
  }

  private countProjectMemberships(userId: string): Promise<number> {
    return this.prisma.membership.count({
      where: {
        projectId: {
          not: null
        },
        userId
      }
    })
  }
}
