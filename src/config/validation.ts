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
  PORT: number
}

const DEFAULT_NODE_ENV: NodeEnv = "development"
const DEFAULT_PORT = 4200
const DEFAULT_DATABASE_RUNTIME_MODE: DatabaseRuntimeMode = "local"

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

  if (errors.length > 0) {
    throw new Error(`Configuration validation failed: ${errors.join("; ")}`)
  }

  return {
    DATABASE_RUNTIME_MODE: databaseRuntimeMode,
    DATABASE_URL: databaseUrl,
    NODE_ENV: nodeEnv,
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
