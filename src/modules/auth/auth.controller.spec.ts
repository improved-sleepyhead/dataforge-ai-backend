import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { hash } from "argon2"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import { PrismaService } from "../../prisma/prisma.service"

import type { UserRecord } from "../../prisma/prisma.service"

type SuperTestTarget = Parameters<typeof request>[0]

interface AuthLoginResponseBody {
  accessToken: string
  user: {
    email: string
    id: string
    name: string
    role: GlobalRole
  }
}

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

describe("AuthController login/current-user API", () => {
  let app: INestApplication | undefined
  let userRecord: UserRecord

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
    userRecord = createUserRecord(await hash(PASSWORD))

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
  })

  beforeEach(() => {
    jest.clearAllMocks()
    prisma.user.findUnique.mockImplementation(
      ({ where }: { where: { email?: string; id?: string } }) => {
        if (where.email === userRecord.email || where.id === userRecord.id) {
          return Promise.resolve(userRecord)
        }

        return Promise.resolve(null)
      }
    )
    prisma.membership.count.mockResolvedValue(0)
  })

  afterAll(async () => {
    await app?.close()
    delete process.env.JWT_SECRET
    delete process.env.DATABASE_URL
  })

  it("logs in and uses the returned JWT on the current-user route", async () => {
    const loginResponse = await request(getServer())
      .post("/api/v1/auth/login")
      .send({ email: userRecord.email, password: PASSWORD })
      .expect(200)

    const loginBody = loginResponse.body as unknown as AuthLoginResponseBody

    expect(loginBody.accessToken).toEqual(expect.any(String))
    expect(loginBody.user).toEqual({
      email: userRecord.email,
      id: userRecord.id,
      name: userRecord.name,
      role: userRecord.role
    })
    expect(loginResponse.body).not.toHaveProperty("refreshToken")
    expect(loginBody.user).not.toHaveProperty("password")
    expect(loginBody.user).not.toHaveProperty("hash")

    const currentUserResponse = await request(getServer())
      .get("/api/v1/users/me")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .expect(200)

    expect(currentUserResponse.body).toEqual(loginBody.user)
  })
})
