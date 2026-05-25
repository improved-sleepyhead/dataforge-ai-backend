export const DATABASE_RUNTIME_MODES = [
  "local",
  "local-kubernetes",
  "stage",
  "production"
] as const

export const NODE_ENV_VALUES = [
  "development",
  "test",
  "staging",
  "production"
] as const

export type DatabaseRuntimeMode = (typeof DATABASE_RUNTIME_MODES)[number]

export type NodeEnv = (typeof NODE_ENV_VALUES)[number]

export interface BackendConfiguration {
  app: {
    apiPrefix: string
    nodeEnv: NodeEnv
    port: number
  }
  database: {
    runtimeMode: DatabaseRuntimeMode
    url: string
  }
  migrations: {
    localDevCommand: "prisma migrate dev"
    runInApplicationBootstrap: false
    stageProdCommand: "prisma migrate deploy"
  }
}

export interface EnvironmentVariables {
  DATABASE_RUNTIME_MODE?: string
  DATABASE_URL?: string
  NODE_ENV?: string
  PORT?: string
}
