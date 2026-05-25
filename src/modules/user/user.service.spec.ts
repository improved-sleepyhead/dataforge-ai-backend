import { NotFoundException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import { PrismaService } from "../../prisma/prisma.service"
import { UserService } from "./user.service"

import type { UserRecord } from "../../prisma/prisma.service"

const userRecord: UserRecord = {
  email: "ml@example.test",
  id: "user_1",
  name: "ML Engineer",
  password: "argon2id_hash",
  role: GlobalRole.ML_ENGINEER
}

describe("UserService", () => {
  let service: UserService
  const prisma = {
    membership: {
      count: jest.fn()
    },
    user: {
      create: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn()
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    service = new UserService(prisma as unknown as PrismaService)
  })

  it("returns a sanitized current user DTO", async () => {
    prisma.user.findUnique.mockResolvedValue(userRecord)

    const result = await service.getById(userRecord.id)

    expect(result).toEqual({
      email: "ml@example.test",
      id: "user_1",
      name: "ML Engineer",
      role: GlobalRole.ML_ENGINEER
    })
    expect(result).not.toHaveProperty("password")
    expect(result).not.toHaveProperty("hash")
  })

  it("returns a sanitized profile DTO with project count", async () => {
    prisma.user.findUnique.mockResolvedValue(userRecord)
    prisma.membership.count.mockResolvedValue(3)

    const result = await service.getProfile(userRecord.id)

    expect(result).toEqual({
      email: "ml@example.test",
      id: "user_1",
      name: "ML Engineer",
      projectsCount: 3,
      role: GlobalRole.ML_ENGINEER
    })
    expect(result).not.toHaveProperty("password")
    expect(result).not.toHaveProperty("hash")
  })

  it("throws when a user does not exist", async () => {
    prisma.user.findUnique.mockResolvedValue(null)

    await expect(service.getById("missing_user")).rejects.toBeInstanceOf(
      NotFoundException
    )
  })
})
