/**
 * Redaction helpers for AuditEvent.metadata (PRD §4.3 / steering 05).
 *
 * Audit metadata is intentionally narrow but historically tends to drift -
 * any new event type can leak raw PII or signed URL query strings if
 * callers serialise their entire context. The helpers here normalise
 * metadata before persistence and are run from AuditService for every
 * event.
 *
 * Rules implemented:
 *   - drop forbidden keys (rawText/rawCsv/rawJsonl/rawPayload/ocrText, ssn,
 *     creditCard, personalEmail, phoneNumber, authorization,
 *     serviceSignature, password, jwt);
 *   - replace URL strings with "[redacted-url]" when they include a query
 *     string (signed URL leak shape);
 *   - replace email-looking values with "[redacted-email]";
 *   - replace long hex tokens (>=64 hex chars) with "[redacted-token]";
 *   - cap top-level string values at 1024 chars and arrays at 64 entries.
 */
const FORBIDDEN_METADATA_KEYS: ReadonlySet<string> = new Set([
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
  "jwt"
])

const URL_WITH_QUERY_PATTERN = /https?:\/\/[^\s?]+\?[^\s]+/gi
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const HEX_TOKEN_PATTERN = /\b[a-f0-9]{64,256}\b/gi
const STRING_VALUE_MAX = 1024
const ARRAY_VALUE_MAX = 64

export function redactAuditMetadata(
  metadata: Record<string, unknown> | null | undefined
): null | Record<string, unknown> {
  if (!metadata) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (FORBIDDEN_METADATA_KEYS.has(key)) continue
    out[key] = redactAuditValue(value)
  }
  return out
}

function redactAuditValue(value: unknown): unknown {
  if (typeof value === "string") return redactStringValue(value)
  if (Array.isArray(value)) {
    return value.slice(0, ARRAY_VALUE_MAX).map(item => redactAuditValue(item))
  }
  if (value && typeof value === "object") {
    return redactAuditMetadata(value as Record<string, unknown>)
  }
  return value
}

function redactStringValue(value: string): string {
  const trimmed = value
    .replace(URL_WITH_QUERY_PATTERN, "[redacted-url]")
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(HEX_TOKEN_PATTERN, "[redacted-token]")
  return trimmed.length > STRING_VALUE_MAX
    ? `${trimmed.slice(0, STRING_VALUE_MAX - 3)}...`
    : trimmed
}

/** Test helpers exported as a single object so the spec can assert exact behaviour. */
export const AUDIT_REDACTION_INTERNALS = {
  ARRAY_VALUE_MAX,
  EMAIL_PATTERN,
  FORBIDDEN_METADATA_KEYS,
  HEX_TOKEN_PATTERN,
  STRING_VALUE_MAX,
  URL_WITH_QUERY_PATTERN
} as const
