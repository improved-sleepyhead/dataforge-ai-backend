import { Controller, HttpCode, Post } from "@nestjs/common"
import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { hash } from "argon2"
import * as request from "supertest"

import { GlobalRole } from "../constants/roles.constants"
import { ServiceAuth } from "../decorators/service-auth.decorator"
import { PrismaService } from "../../prisma/prisma.service"

import type { UserRecord } from "../../prisma/prisma.service"

type SuperTestTarget = Parameters<typeof request>[0]

const PASSWORD = "correct-password"

@Controller("internal/security-test")
class InternalSecurityTestController {
  @Post()
  @HttpCode(204)
  @ServiceAuth()
  receiveEvent(): void {
    return undefined
  }
}

function createUserRecord(role: GlobalRole): UserRecord {
  return {
    email: `${role.toLowerCase()}@example.test`,
    id: `user_${role.toLowerCase()}`,
    name: `${role} User`,
    password: "argon2id_hash",
    role
  }
}

describe("security guard API behavior", () => {
  let app: INestApplication | undefined
  const viewerUser = createUserRecord(GlobalRole.VIEWER)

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
    process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET = "internal-test-secret"
    viewerUser.password = await hash(PASSWORD)

    const { AppModule } = await import("src/app.module")
    const moduleRef = await Test.createTestingModule({
      controllers: [InternalSecurityTestController],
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
        if (where.email === viewerUser.email || where.id === viewerUser.id) {
          return Promise.resolve(viewerUser)
        }

        return Promise.resolve(null)
      }
    )
    prisma.membership.count.mockResolvedValue(0)
  })

  afterAll(async () => {
    await app?.close()
    delete process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET
    delete process.env.JWT_SECRET
    delete process.env.DATABASE_URL
  })

  it("rejects a protected endpoint without JWT", async () => {
    await request(getServer()).get("/api/v1/users/me").expect(401)
  })

  it("rejects a role-protected endpoint for an insufficient role", async () => {
    const loginResponse = await request(getServer())
      .post("/api/v1/auth/login")
      .send({ email: viewerUser.email, password: PASSWORD })
      .expect(200)
    const loginBody = loginResponse.body as unknown as { accessToken: string }

    await request(getServer())
      .get("/api/v1/users/user_admin")
      .set("Authorization", `Bearer ${loginBody.accessToken}`)
      .expect(403)
  })

  it("rejects an internal endpoint without service signature", async () => {
    await request(getServer())
      .post("/api/v1/internal/security-test")
      .expect(401)
  })
})
