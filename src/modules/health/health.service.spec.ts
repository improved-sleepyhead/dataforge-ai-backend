import { ServiceUnavailableException } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { PrismaService } from "../../prisma/prisma.service"
import { HealthService } from "./health.service"

function buildConfig(): ConfigService {
  return {
    get: jest.fn().mockReturnValue("api/v1")
  } as unknown as ConfigService
}

function buildPrisma(query: jest.Mock): PrismaService {
  return {
    $queryRaw: query
  } as unknown as PrismaService
}

describe("HealthService", () => {
  it("liveness returns ok and uptime without touching the database", () => {
    const queryRaw = jest.fn()
    const service = new HealthService(buildConfig(), buildPrisma(queryRaw))
    const result = service.liveness()
    expect(result.status).toBe("ok")
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0)
    expect(queryRaw).not.toHaveBeenCalled()
  })

  it("readiness returns ready when SELECT 1 succeeds", async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ "?column?": 1 }])
    const service = new HealthService(buildConfig(), buildPrisma(queryRaw))
    const result = await service.readiness()
    expect(result.status).toBe("ready")
    expect(result.checks).toHaveLength(1)
    expect(result.checks[0]).toMatchObject({ name: "postgres", status: "ok" })
    expect(queryRaw).toHaveBeenCalledTimes(1)
  })

  it("readiness throws ServiceUnavailableException when postgres probe fails", async () => {
    const queryRaw = jest.fn().mockRejectedValue(new Error("ECONNREFUSED"))
    const service = new HealthService(buildConfig(), buildPrisma(queryRaw))
    let captured: ServiceUnavailableException | undefined
    try {
      await service.readiness()
    } catch (error) {
      captured = error as ServiceUnavailableException
    }
    expect(captured).toBeInstanceOf(ServiceUnavailableException)
    const response = captured?.getResponse() as {
      code?: string
      details?: { checks: Array<{ name: string; status: string }> }
    }
    expect(response?.code).toBe("SERVICE_UNAVAILABLE")
    expect(
      response?.details?.checks?.find(c => c.name === "postgres")?.status
    ).toBe("fail")
  })

  it("version returns appVersion / contractVersion / gitSha pulled from env", () => {
    const originals = {
      APP_VERSION: process.env.APP_VERSION,
      CONTRACT_VERSION: process.env.CONTRACT_VERSION,
      GIT_SHA: process.env.GIT_SHA
    }
    process.env.APP_VERSION = "1.2.3"
    process.env.CONTRACT_VERSION = "v1"
    process.env.GIT_SHA = "abc1234"
    try {
      const service = new HealthService(buildConfig(), buildPrisma(jest.fn()))
      const result = service.version()
      expect(result).toMatchObject({
        appVersion: "1.2.3",
        contractVersion: "v1",
        gitSha: "abc1234"
      })
      expect(result.startedAtIso).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(result.apiPrefix).toBe("api/v1")
    } finally {
      process.env.APP_VERSION = originals.APP_VERSION
      process.env.CONTRACT_VERSION = originals.CONTRACT_VERSION
      process.env.GIT_SHA = originals.GIT_SHA
    }
  })

  it("version returns null gitSha when env is unset", () => {
    const original = process.env.GIT_SHA
    delete process.env.GIT_SHA
    try {
      const service = new HealthService(buildConfig(), buildPrisma(jest.fn()))
      const result = service.version()
      expect(result.gitSha).toBeNull()
    } finally {
      if (original !== undefined) process.env.GIT_SHA = original
    }
  })
})
