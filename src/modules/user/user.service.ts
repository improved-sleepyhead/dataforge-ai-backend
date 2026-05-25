import { Injectable, NotFoundException } from "@nestjs/common"
import { hash } from "argon2"

import {
  PrismaService,
  type UserRecord,
  type UserWriteData
} from "../../prisma/prisma.service"
import { CreateUserDto, UpdateUserDto } from "./dto/user.dto"
import { UserDashboardDto } from "./dto/user-profile.dto"

@Injectable()
export class UserService {
  constructor(private prisma: PrismaService) {}

  async getById(id: string): Promise<UserRecord> {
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

  // Получаем статистику одним эффективным запросом
  async getDashboard(userId: string): Promise<UserDashboardDto> {
    const projectsCount = await this.prisma.membership.count({
      where: {
        projectId: {
          not: null
        },
        userId
      }
    })

    return {
      totalDefects: 0,
      activeDefects: 0,
      closedDefects: 0,
      overdueDefects: 0,
      projectsCount
    }
  }

  async create(dto: CreateUserDto): Promise<UserRecord> {
    const hashedPassword = await hash(dto.password)

    return this.prisma.user.create({
      data: {
        ...dto,
        password: hashedPassword
      }
    })
  }

  async update(id: string, dto: UpdateUserDto): Promise<UserRecord> {
    const data: Partial<UserWriteData> = { ...dto }

    if (dto.password) {
      data.password = await hash(dto.password)
    }

    // Проверяем существование
    await this.getById(id)

    return this.prisma.user.update({
      where: { id },
      data
    })
  }

  async delete(id: string): Promise<UserRecord> {
    await this.getById(id) // Проверка
    return this.prisma.user.delete({
      where: { id }
    })
  }
}
