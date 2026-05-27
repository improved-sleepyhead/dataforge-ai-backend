import { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import * as request from "supertest"

import {
  ServiceSignatureGuard,
  createBodyHash,
  createServiceSignature,
  SERVICE_SIGNATURE_HEADERS
} from "src/common/guards/service-signature.guard"

import type { PlatformJobRecord } from "../../prisma/prisma.service"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { InternalJobEventsController } from "./internal-job-events.controller"
import { JobBridgeIngestService } from "./job-bridge-ingest.service"
import { PlatformJobStatus } from "./job-state-machine"

type SuperTestTarget = Parameters<typeof request>[0]

const BUCKET = "dataforgeai-artifacts"
const SECRET = "internal-test-secret"
const SERVICE = "dataforgeai-ml-service"
const JOB_ID = "job_1"

class StubBridge {
  ingest = jest.fn()
}

describe("InternalJobEventsController API", () => {
  let app: INestApplication | undefined
  const stubBridge = new StubBridge()

  const getServer = (): SuperTestTarget => {
    if (!app) throw new Error("Nest application was not initialized")
    return app.getHttpServer() as unknown as SuperTestTarget
  }

  beforeAll(async () => {
    process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET = SECRET

    const moduleRef = await Test.createTestingModule({
      controllers: [InternalJobEventsController],
      providers: [
        ServiceSignatureGuard,
        ArtifactScopeValidator,
        { provide: JobBridgeIngestService, useValue: stubBridge },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, fallback?: unknown) => {
              if (key === "INTERNAL_STATUS_BRIDGE_SIGNING_SECRET") return SECRET
              if (key === "INTERNAL_STATUS_BRIDGE_SERVICE_NAME") return SERVICE
              if (key === "INTERNAL_STATUS_BRIDGE_SIGNATURE_TTL_SECONDS")
                return 300
              return fallback
            },
            getOrThrow: (key: string) => {
              if (key === "objectStorage.bucket") return BUCKET
              throw new Error(`Missing config: ${key}`)
            }
          }
        }
      ]
    }).compile()

    app = moduleRef.createNestApplication()
    app.setGlobalPrefix("api/v1")
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    delete process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET
  })

  beforeEach(() => {
    stubBridge.ingest.mockReset()
    stubBridge.ingest.mockResolvedValue({
      duplicateTerminal: false,
      event: { id: "event_1" },
      job: {
        id: JOB_ID,
        progress: 30,
        stage: "PROFILING",
        status: PlatformJobStatus.RUNNING
      } as Partial<PlatformJobRecord>,
      registeredArtifactIds: []
    })
  })

  it("rejects requests without a service signature with 401", async () => {
    await request(getServer())
      .post(`/api/v1/internal/jobs/${JOB_ID}/events`)
      .send({ stage: "PROFILING", status: PlatformJobStatus.RUNNING })
      .expect(401)
  })

  it("accepts a valid signature, calls the bridge service and returns 202", async () => {
    const timestamp = new Date().toISOString()
    const requestId = "req_test_1"
    const path = `/api/v1/internal/jobs/${JOB_ID}/events`
    const body = {
      progress: 30,
      stage: "PROFILING",
      status: PlatformJobStatus.RUNNING
    }
    const bodyHash = createBodyHash(body)
    const signature = createServiceSignature({
      bodyHash,
      method: "POST",
      path,
      requestId,
      secret: SECRET,
      service: SERVICE,
      timestamp
    })

    await request(getServer())
      .post(path)
      .set(SERVICE_SIGNATURE_HEADERS.service, SERVICE)
      .set(SERVICE_SIGNATURE_HEADERS.requestId, requestId)
      .set(SERVICE_SIGNATURE_HEADERS.timestamp, timestamp)
      .set(SERVICE_SIGNATURE_HEADERS.bodyHash, bodyHash)
      .set(SERVICE_SIGNATURE_HEADERS.signature, signature)
      .send(body)
      .expect(202)

    expect(stubBridge.ingest).toHaveBeenCalledWith(
      expect.objectContaining({
        platformJobId: JOB_ID,
        progress: 30,
        stage: "PROFILING",
        status: PlatformJobStatus.RUNNING
      })
    )
  })
})
