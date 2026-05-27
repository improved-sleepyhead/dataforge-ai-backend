import type { BackendConfiguration } from "./env.schema"

import { validate } from "./validation"

export const configuration = (): BackendConfiguration => {
  const env = validate(process.env)

  return {
    app: {
      apiPrefix: "api/v1",
      nodeEnv: env.NODE_ENV,
      port: env.PORT
    },
    compute: {
      baseUrl: env.COMPUTE_BASE_URL,
      healthTimeoutMs: env.COMPUTE_HEALTH_TIMEOUT_MS,
      jobTimeoutMs: env.COMPUTE_JOB_TIMEOUT_MS,
      serviceIdentity: env.COMPUTE_SERVICE_IDENTITY,
      signatureTtlSeconds: env.COMPUTE_SIGNATURE_TTL_SECONDS,
      signingSecret: env.COMPUTE_SIGNING_SECRET
    },
    database: {
      runtimeMode: env.DATABASE_RUNTIME_MODE,
      url: env.DATABASE_URL
    },
    objectStorage: {
      accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
      bucket: env.OBJECT_STORAGE_BUCKET,
      endpoint: env.OBJECT_STORAGE_ENDPOINT,
      forcePathStyle: env.OBJECT_STORAGE_FORCE_PATH_STYLE,
      region: env.OBJECT_STORAGE_REGION,
      secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
      signedUrlTtlSeconds: env.OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS
    },
    migrations: {
      localDevCommand: "prisma migrate dev",
      runInApplicationBootstrap: false,
      stageProdCommand: "prisma migrate deploy"
    }
  }
}
