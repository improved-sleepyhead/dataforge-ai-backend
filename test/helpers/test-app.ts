/**
 * Bootstraps a NestJS test application against a real PostgreSQL database.
 *
 * The only providers that are overridden are the two boundaries the backend
 * is forbidden from talking to in tests:
 *
 *   - COMPUTE_HTTP_CLIENT: replaces fetch() to the Python ML service. The
 *     fake records each outbound dispatch and answers with a synthetic
 *     `{ status: "ACCEPTED", platform_job_id, compute_run_id }`.
 *   - OBJECT_STORAGE_S3_CLIENT: replaces the AWS SDK signer with a stub that
 *     returns a deterministic URL pattern the test can recognise.
 *
 * Everything else - PrismaService, ConfigService, signature guards, audit,
 * RBAC, state machines - runs in real mode.
 */
import type { INestApplication } from "@nestjs/common"
import { ValidationPipe } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import * as cookieParser from "cookie-parser"

import { AppModule } from "src/app.module"
import { HttpExceptionFilter } from "src/common/filters/http-exception.filter"
import { RequestIdInterceptor } from "src/common/interceptors/request-id.interceptor"
import {
  COMPUTE_HTTP_CLIENT,
  type ComputeHttpClient,
  type ComputeHttpRequest,
  type ComputeHttpResponse
} from "src/modules/compute/compute-http"
import { OBJECT_STORAGE_S3_CLIENT } from "src/modules/artifacts/object-storage.service"

export interface FakeComputeDispatch {
  body: object | undefined
  headers: Record<string, string>
  method: string
  path: string
  url: string
}

export interface FakeComputeClient extends ComputeHttpClient {
  dispatches: FakeComputeDispatch[]
  reset(): void
}

export interface FakeS3Client {
  getSignedUrlPromise(
    operation: "getObject" | "putObject",
    params: object
  ): Promise<string>
  putObject(params: object): { promise(): Promise<unknown> }
}

export interface BootstrappedApp {
  app: INestApplication
  config: ConfigService
  computeFake: FakeComputeClient
  s3Fake: FakeS3Client
}

const DEFAULT_COMPUTE_RUN_ID = "compute_run_e2e"

export function makeFakeComputeClient(): FakeComputeClient {
  const dispatches: FakeComputeDispatch[] = []
  return {
    dispatches,
    reset(): void {
      dispatches.length = 0
    },
    send(request: ComputeHttpRequest): Promise<ComputeHttpResponse> {
      const url = new URL(request.url)
      const path = url.pathname
      const body =
        request.body !== undefined
          ? (JSON.parse(request.body) as object)
          : undefined
      dispatches.push({
        body,
        headers: { ...request.headers },
        method: request.method,
        path,
        url: request.url
      })

      const platformJobId =
        body !== undefined &&
        typeof (body as Record<string, unknown>).platform_job_id === "string"
          ? ((body as Record<string, unknown>).platform_job_id as string)
          : "pj_unknown"

      const responseBody = JSON.stringify({
        compute_run_id: `${DEFAULT_COMPUTE_RUN_ID}_${dispatches.length}`,
        platform_job_id: platformJobId,
        status: "ACCEPTED"
      })

      return Promise.resolve({
        body: responseBody,
        headers: { "content-type": "application/json" },
        status: 202
      })
    }
  }
}

export function makeFakeS3Client(): FakeS3Client {
  return {
    getSignedUrlPromise: operation =>
      Promise.resolve(
        `https://signed.test.local/${operation}?token=stub&expires=900`
      ),
    putObject: () => ({
      promise: () => Promise.resolve({})
    })
  }
}

export async function bootstrapTestApp(): Promise<BootstrappedApp> {
  const computeFake = makeFakeComputeClient()
  const s3Fake = makeFakeS3Client()

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule]
  })
    .overrideProvider(COMPUTE_HTTP_CLIENT)
    .useValue(computeFake)
    .overrideProvider(OBJECT_STORAGE_S3_CLIENT)
    .useValue(s3Fake)
    .compile()

  const app = moduleRef.createNestApplication()
  app.setGlobalPrefix("api/v1")
  app.use(cookieParser())
  app.useGlobalPipes(
    new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true })
  )
  app.useGlobalFilters(new HttpExceptionFilter())
  app.useGlobalInterceptors(new RequestIdInterceptor())
  await app.init()

  const config = app.get(ConfigService)

  return { app, computeFake, config, s3Fake }
}
