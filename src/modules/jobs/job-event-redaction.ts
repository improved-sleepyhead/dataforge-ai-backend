const SENSITIVE_KEY_PATTERN =
  /\b(rawText|rawCsv|rawJsonl|rawPayload|ocrText|pii|ssn|creditCard|authorization|serviceSignature|x-dataforge-signature|bearer)\b/i
const URL_WITH_QUERY_PATTERN = /https?:\/\/[^\s?]+\?[^\s]+/gi
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PHONE_PATTERN = /(?:\+?\d[\d .()_-]{7,}\d)/g
const HEX_SIGNATURE_PATTERN = /\b[a-f0-9]{64,128}\b/gi
/**
 * Token-like strings shaped as `aaaa.bbbb.cccc` where at least one segment
 * is long base64url. Real JWTs and signed payloads from external services
 * always carry a long-base64 segment. The pattern requires a "long" first
 * segment (>=10 base64url chars) so we don't accidentally redact ordinary
 * dotted identifiers like `service.module.fn`.
 */
const JWT_LIKE_PATTERN =
  /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\b/g

export function sanitizeJobEventMessage(
  message: null | string | undefined
): null | string {
  if (message === null || message === undefined) return null
  const trimmed = message.trim()
  if (trimmed.length === 0) return null

  if (SENSITIVE_KEY_PATTERN.test(trimmed)) {
    return "Redacted job event message."
  }

  const redacted = trimmed
    .replace(URL_WITH_QUERY_PATTERN, "[redacted-url]")
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(PHONE_PATTERN, "[redacted-phone]")
    .replace(HEX_SIGNATURE_PATTERN, "[redacted-token]")
    .replace(JWT_LIKE_PATTERN, "[redacted-token]")

  return redacted.length > 2048 ? `${redacted.slice(0, 2045)}...` : redacted
}
