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
  objectStorage: {
    accessKeyId?: string
    bucket: string
    endpoint?: string
    forcePathStyle: boolean
    region: string
    secretAccessKey?: string
    signedUrlTtlSeconds: number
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
  OBJECT_STORAGE_ACCESS_KEY_ID?: string
  OBJECT_STORAGE_BUCKET?: string
  OBJECT_STORAGE_ENDPOINT?: string
  OBJECT_STORAGE_FORCE_PATH_STYLE?: string
  OBJECT_STORAGE_REGION?: string
  OBJECT_STORAGE_SECRET_ACCESS_KEY?: string
  OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS?: string
  PORT?: string
}
