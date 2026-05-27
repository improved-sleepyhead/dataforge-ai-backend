import {
  DATABASE_RUNTIME_MODES,
  type DatabaseRuntimeMode,
  type EnvironmentVariables,
  NODE_ENV_VALUES,
  type NodeEnv
} from "./env.schema"

interface ValidatedEnvironment {
  DATABASE_RUNTIME_MODE: DatabaseRuntimeMode
  DATABASE_URL: string
  NODE_ENV: NodeEnv
  OBJECT_STORAGE_ACCESS_KEY_ID?: string
  OBJECT_STORAGE_BUCKET: string
  OBJECT_STORAGE_ENDPOINT?: string
  OBJECT_STORAGE_FORCE_PATH_STYLE: boolean
  OBJECT_STORAGE_REGION: string
  OBJECT_STORAGE_SECRET_ACCESS_KEY?: string
  OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: number
  PORT: number
}

const DEFAULT_NODE_ENV: NodeEnv = "development"
const DEFAULT_PORT = 4200
const DEFAULT_DATABASE_RUNTIME_MODE: DatabaseRuntimeMode = "local"
const DEFAULT_OBJECT_STORAGE_BUCKET = "dataforgeai-artifacts"
const DEFAULT_OBJECT_STORAGE_REGION = "us-east-1"
const DEFAULT_SIGNED_URL_TTL_SECONDS = 600
const MIN_SIGNED_URL_TTL_SECONDS = 60
const MAX_SIGNED_URL_TTL_SECONDS = 900

export function validate(
  config: NodeJS.ProcessEnv | EnvironmentVariables
): ValidatedEnvironment {
  const errors: string[] = []
  const databaseUrl = readRequiredString(
    config.DATABASE_URL,
    "DATABASE_URL",
    errors
  )
  const nodeEnv = readEnumValue(
    config.NODE_ENV,
    "NODE_ENV",
    NODE_ENV_VALUES,
    DEFAULT_NODE_ENV,
    errors
  )
  const databaseRuntimeMode = readEnumValue(
    config.DATABASE_RUNTIME_MODE,
    "DATABASE_RUNTIME_MODE",
    DATABASE_RUNTIME_MODES,
    DEFAULT_DATABASE_RUNTIME_MODE,
    errors
  )
  const port = readPort(config.PORT, errors)
  const bucket = readOptionalString(
    config.OBJECT_STORAGE_BUCKET,
    DEFAULT_OBJECT_STORAGE_BUCKET
  )
  const region = readOptionalString(
    config.OBJECT_STORAGE_REGION,
    DEFAULT_OBJECT_STORAGE_REGION
  )
  const endpoint = readOptionalString(config.OBJECT_STORAGE_ENDPOINT)
  const accessKeyId = readOptionalString(config.OBJECT_STORAGE_ACCESS_KEY_ID)
  const secretAccessKey = readOptionalString(
    config.OBJECT_STORAGE_SECRET_ACCESS_KEY
  )
  const forcePathStyle = readBoolean(
    config.OBJECT_STORAGE_FORCE_PATH_STYLE,
    Boolean(endpoint)
  )
  const signedUrlTtl = readSignedUrlTtl(
    config.OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS,
    errors
  )

  if (errors.length > 0) {
    throw new Error(`Configuration validation failed: ${errors.join("; ")}`)
  }

  return {
    DATABASE_RUNTIME_MODE: databaseRuntimeMode,
    DATABASE_URL: databaseUrl,
    NODE_ENV: nodeEnv,
    OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId,
    OBJECT_STORAGE_BUCKET: bucket,
    OBJECT_STORAGE_ENDPOINT: endpoint,
    OBJECT_STORAGE_FORCE_PATH_STYLE: forcePathStyle,
    OBJECT_STORAGE_REGION: region,
    OBJECT_STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
    OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: signedUrlTtl,
    PORT: port
  }
}

function readRequiredString(
  value: string | undefined,
  name: string,
  errors: string[]
): string {
  if (!value || value.trim().length === 0) {
    errors.push(`${name} is required`)
    return ""
  }

  return value
}

function readOptionalString(value: string | undefined): string | undefined
function readOptionalString(value: string | undefined, fallback: string): string
function readOptionalString(
  value: string | undefined,
  fallback?: string
): string | undefined {
  if (!value || value.trim().length === 0) {
    return fallback
  }

  return value.trim()
}

function readEnumValue<const TValues extends readonly string[]>(
  value: string | undefined,
  name: string,
  allowedValues: TValues,
  defaultValue: TValues[number],
  errors: string[]
): TValues[number] {
  if (!value || value.trim().length === 0) {
    return defaultValue
  }

  if (allowedValues.includes(value)) {
    return value
  }

  errors.push(`${name} must be one of: ${allowedValues.join(", ")}`)
  return defaultValue
}

function readPort(value: string | undefined, errors: string[]): number {
  if (!value || value.trim().length === 0) {
    return DEFAULT_PORT
  }

  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push("PORT must be an integer between 1 and 65535")
    return DEFAULT_PORT
  }

  return port
}

function readSignedUrlTtl(value: string | undefined, errors: string[]): number {
  if (!value || value.trim().length === 0) {
    return DEFAULT_SIGNED_URL_TTL_SECONDS
  }

  const ttl = Number(value)
  if (
    !Number.isInteger(ttl) ||
    ttl < MIN_SIGNED_URL_TTL_SECONDS ||
    ttl > MAX_SIGNED_URL_TTL_SECONDS
  ) {
    errors.push(
      `OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS must be an integer between ${MIN_SIGNED_URL_TTL_SECONDS} and ${MAX_SIGNED_URL_TTL_SECONDS}`
    )
    return DEFAULT_SIGNED_URL_TTL_SECONDS
  }

  return ttl
}

function readBoolean(
  value: string | undefined,
  defaultValue: boolean
): boolean {
  if (!value || value.trim().length === 0) {
    return defaultValue
  }

  const normalized = value.trim().toLowerCase()
  if (["true", "1", "yes", "on"].includes(normalized)) return true
  if (["false", "0", "no", "off"].includes(normalized)) return false

  return defaultValue
}
