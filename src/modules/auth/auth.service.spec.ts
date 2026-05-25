import { UnauthorizedException } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { hash } from "argon2"

import { GlobalRole } from "src/common/constants/roles.constants"
import { AuthService } from "./auth.service"
import { UserService } from "../user/user.service"

import type { UserRecord } from "../../prisma/prisma.service"

const PASSWORD = "correct-password"

function createUserRecord(password: string): UserRecord {
  return {
    email: "ml@example.test",
    id: "user_1",
    name: "ML Engineer",
    password,
    role: GlobalRole.ML_ENGINEER
  }
}

describe("AuthService", () => {
  let service: AuthService
  let userRecord: UserRecord

  const userService = {
    create: jest.fn(),
    getByEmail: jest.fn(),
    getById: jest.fn()
  }

  beforeEach(async () => {
    jest.clearAllMocks()
    userRecord = createUserRecord(await hash(PASSWORD))
    service = new AuthService(
      new JwtService({ secret: "test-jwt-secret" }),
      userService as unknown as UserService
    )
  })

  it("logs in with a sanitized auth response", async () => {
    userService.getByEmail.mockResolvedValue(userRecord)

    const result = await service.login({
      email: userRecord.email,
      password: PASSWORD
    })

    expect(result.accessToken).toEqual(expect.any(String))
    expect(result.refreshToken).toEqual(expect.any(String))
    expect(result.user).toEqual({
      email: userRecord.email,
      id: userRecord.id,
      name: userRecord.name,
      role: userRecord.role
    })
    expect(result.user).not.toHaveProperty("password")
    expect(result.user).not.toHaveProperty("hash")
  })

  it("rejects an invalid password", async () => {
    userService.getByEmail.mockResolvedValue(userRecord)

    await expect(
      service.login({ email: userRecord.email, password: "wrong-password" })
    ).rejects.toBeInstanceOf(UnauthorizedException)
  })
})
