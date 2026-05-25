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
    database: {
      runtimeMode: env.DATABASE_RUNTIME_MODE,
      url: env.DATABASE_URL
    },
    migrations: {
      localDevCommand: "prisma migrate dev",
      runInApplicationBootstrap: false,
      stageProdCommand: "prisma migrate deploy"
    }
  }
}
