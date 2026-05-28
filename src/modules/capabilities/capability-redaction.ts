/**
 * Redact a capabilities response from Python before storing or returning it
 * to the UI (PRD section 4.3 / steering 10).
 *
 * Backend caches Python's capability snapshot but must not blindly trust the
 * payload — Python may include internal fields like signed URLs, internal
 * registry endpoints, or internal-only flags. This redactor:
 *
 *   - drops forbidden keys at any nesting level (rawText/rawCsv/...,
 *     authorization, serviceSignature, internalEndpoint, debug, secret*);
 *   - replaces URL strings carrying a query string with [redacted-url] so
 *     accidental signed URL leaks are normalised;
 *   - replaces email-looking values with [redacted-email];
 *   - clamps top-level string values at 4096 chars and arrays at 256
 *     entries (capabilities tend to be larger than audit metadata).
 *
 * The shape of the capabilities payload itself is intentionally not
 * validated here — we only enforce a privacy/safety floor.
 */
const FORBIDDEN_CAPABILITY_KEYS: ReadonlySet<string> = new Set([
  "rawText",
  "rawCsv",
  "rawJsonl",
  "rawPayload",
  "ocrText",
  "authorization",
  "serviceSignature",
  "x-dataforge-signature",
  "internalEndpoint",
  "debug",
  "secret",
  "secretToken",
  "password",
  "jwt"
])

const URL_WITH_QUERY_PATTERN = /https?:\/\/[^\s?]+\?[^\s]+/gi
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const STRING_VALUE_MAX = 4096
const ARRAY_VALUE_MAX = 256

export function redactCapabilities(
  capabilities: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!capabilities) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(capabilities)) {
    if (FORBIDDEN_CAPABILITY_KEYS.has(key)) continue
    out[key] = redactValue(value)
  }
  return out
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactStringValue(value)
  if (Array.isArray(value)) {
    return value.slice(0, ARRAY_VALUE_MAX).map(item => redactValue(item))
  }
  if (value && typeof value === "object") {
    return redactCapabilities(value as Record<string, unknown>)
  }
  return value
}

function redactStringValue(value: string): string {
  const trimmed = value
    .replace(URL_WITH_QUERY_PATTERN, "[redacted-url]")
    .replace(EMAIL_PATTERN, "[redacted-email]")
  return trimmed.length > STRING_VALUE_MAX
    ? `${trimmed.slice(0, STRING_VALUE_MAX - 3)}...`
    : trimmed
}
