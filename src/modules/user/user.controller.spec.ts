import type { INestApplication } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { Test } from "@nestjs/testing"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import { PrismaService } from "../../prisma/prisma.service"

import type { UserRecord } from "../../prisma/prisma.service"

type SuperTestTarget = Parameters<typeof request>[0]

const userRecord: UserRecord = {
  email: "ml@example.test",
  id: "user_1",
  name: "ML Engineer",
  password: "argon2id_hash",
  role: GlobalRole.ML_ENGINEER
}

describe("UserController current user API", () => {
  let app: INestApplication | undefined
  let jwtService: JwtService

  const getServer = (): SuperTestTarget => {
    if (!app) throw new Error("Nest application was not initialized")
    return app.getHttpServer() as unknown as SuperTestTarget
  }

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

  beforeAll(async () => {
    process.env.DATABASE_URL =
      "postgresql://user:password@localhost:5432/dataforgeai"
    process.env.JWT_SECRET = "test-jwt-secret"

    const { AppModule } = await import("src/app.module")
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile()

    app = moduleRef.createNestApplication()
    app.setGlobalPrefix("api/v1")
    await app.init()

    jwtService = moduleRef.get(JwtService)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    prisma.user.findUnique.mockResolvedValue(userRecord)
    prisma.membership.count.mockResolvedValue(2)
  })

  afterAll(async () => {
    await app?.close()
    delete process.env.JWT_SECRET
    delete process.env.DATABASE_URL
  })

  it("returns the current user without password or hash fields", async () => {
    const token = jwtService.sign({ id: userRecord.id })

    const response = await request(getServer())
      .get("/api/v1/users/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200)

    expect(response.body).toEqual({
      email: "ml@example.test",
      id: "user_1",
      name: "ML Engineer",
      role: GlobalRole.ML_ENGINEER
    })
    expect(response.body).not.toHaveProperty("password")
    expect(response.body).not.toHaveProperty("hash")
  })

  it("returns the current user profile without sensitive fields", async () => {
    const token = jwtService.sign({ id: userRecord.id })

    const response = await request(getServer())
      .get("/api/v1/users/me/profile")
      .set("Authorization", `Bearer ${token}`)
      .expect(200)

    expect(response.body).toEqual({
      email: "ml@example.test",
      id: "user_1",
      name: "ML Engineer",
      projectsCount: 2,
      role: GlobalRole.ML_ENGINEER
    })
    expect(response.body).not.toHaveProperty("password")
    expect(response.body).not.toHaveProperty("hash")
  })
})
