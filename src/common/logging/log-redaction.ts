/**
 * Privacy-safe logging helpers (PRD §9.4 / steering 05).
 *
 * Backend logs MUST NOT contain raw CSV rows, JSONL text, OCR content, raw
 * PII spans, signed URL query strings, service signatures or full request
 * bodies. The helpers here normalise log message strings and structured log
 * payloads before they are emitted by NestJS Logger / pino-style transports.
 *
 * Strategy:
 *   - drop forbidden top-level keys at any depth (rawText/rawCsv/rawJsonl/
 *     rawPayload/ocrText/ssn/creditCard/personalEmail/phoneNumber,
 *     authorization, serviceSignature, x-dataforge-signature, password,
 *     jwt, secret/secretToken);
 *   - replace URL strings carrying a query string with [redacted-url] (this
 *     is the canonical signed URL leak shape);
 *   - replace email-looking values with [redacted-email];
 *   - replace long hex tokens (>=64 chars) with [redacted-token];
 *   - clamp top-level string values at 2048 chars and arrays at 64 entries.
 *
 * The helpers are pure and synchronous so they can be called from any logger
 * implementation including the bundled Nest Logger.
 */
const FORBIDDEN_LOG_KEYS: ReadonlySet<string> = new Set([
  "rawText",
  "rawCsv",
  "rawJsonl",
  "rawPayload",
  "ocrText",
  "ssn",
  "creditCard",
  "personalEmail",
  "phoneNumber",
  "authorization",
  "serviceSignature",
  "x-dataforge-signature",
  "password",
  "jwt",
  "secret",
  "secretToken"
])

const URL_WITH_QUERY_PATTERN = /https?:\/\/[^\s?]+\?[^\s]+/gi
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const HEX_TOKEN_PATTERN = /\b[a-f0-9]{64,256}\b/gi
const JWT_LIKE_PATTERN =
  /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\b/g
const STRING_VALUE_MAX = 2048
const ARRAY_VALUE_MAX = 64

/** Redact a single log message string. */
export function redactLogValue(value: string): string {
  if (typeof value !== "string") return value
  const trimmed = value
    .replace(URL_WITH_QUERY_PATTERN, "[redacted-url]")
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(HEX_TOKEN_PATTERN, "[redacted-token]")
    .replace(JWT_LIKE_PATTERN, "[redacted-token]")
  return trimmed.length > STRING_VALUE_MAX
    ? `${trimmed.slice(0, STRING_VALUE_MAX - 3)}...`
    : trimmed
}

/**
 * Recursively redact a log payload (object). Returns a new object with the
 * same shape minus forbidden keys; arrays and nested objects are traversed.
 */
export function redactLogPayload(
  payload: Record<string, unknown> | null | undefined
): null | Record<string, unknown> {
  if (!payload) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) {
    if (FORBIDDEN_LOG_KEYS.has(key)) continue
    out[key] = redactLogValueInternal(value)
  }
  return out
}

function redactLogValueInternal(value: unknown): unknown {
  if (typeof value === "string") return redactLogValue(value)
  if (Array.isArray(value)) {
    return value
      .slice(0, ARRAY_VALUE_MAX)
      .map(item => redactLogValueInternal(item))
  }
  if (value && typeof value === "object") {
    return redactLogPayload(value as Record<string, unknown>)
  }
  return value
}

/** Internals exposed so the spec can assert exact behaviour. */
export const LOG_REDACTION_INTERNALS = {
  ARRAY_VALUE_MAX,
  EMAIL_PATTERN,
  FORBIDDEN_LOG_KEYS,
  HEX_TOKEN_PATTERN,
  STRING_VALUE_MAX,
  URL_WITH_QUERY_PATTERN
} as const
