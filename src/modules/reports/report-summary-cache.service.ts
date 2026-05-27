import { Injectable } from "@nestjs/common"

/**
 * Lightweight summary helper that pulls the small JSON summary cached in
 * Artifact.metadata.summary by Python (PRD §11.2 Report summary cache).
 *
 * Rules enforced here:
 *
 *   - summary is derived from an immutable report artifact;
 *   - summary never contains raw PII (callers must not store such fields
 *     into artifact metadata; this helper rejects known unsafe keys);
 *   - sourceArtifactId/sourceArtifactSha256 are returned alongside the
 *     summary so the UI can verify cache consistency without re-downloading
 *     the original artifact.
 */
export interface SummarySourceArtifact {
  id: string
  isImmutable: boolean
  metadata?: null | Record<string, unknown>
  sha256?: null | string
}

export interface SummaryEnvelope {
  summary: null | Record<string, unknown>
  sourceArtifactId: null | string
  sourceArtifactSha256: null | string
}

const FORBIDDEN_SUMMARY_KEYS: ReadonlySet<string> = new Set([
  "rawText",
  "rawCsv",
  "rawJsonl",
  "rawPayload",
  "ssn",
  "creditCard",
  "personalEmail",
  "phoneNumber"
])

@Injectable()
export class ReportSummaryCacheService {
  pickSummary(artifact: SummarySourceArtifact): SummaryEnvelope {
    const baseEnvelope: SummaryEnvelope = {
      sourceArtifactId: artifact.id,
      sourceArtifactSha256: artifact.sha256 ?? null,
      summary: null
    }
    if (!artifact.isImmutable) {
      // PRD §11.2 forbids deriving summaries from mutable artifacts.
      return baseEnvelope
    }
    const candidate = artifact.metadata?.summary
    if (
      !candidate ||
      typeof candidate !== "object" ||
      Array.isArray(candidate)
    ) {
      return baseEnvelope
    }
    return {
      ...baseEnvelope,
      summary: redactSummary(candidate as Record<string, unknown>)
    }
  }
}

function redactSummary(
  summary: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(summary)) {
    if (FORBIDDEN_SUMMARY_KEYS.has(key)) continue
    result[key] = redactSummaryValue(value)
  }
  return result
}

function redactSummaryValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => redactSummaryValue(item))
  }
  if (value && typeof value === "object") {
    return redactSummary(value as Record<string, unknown>)
  }
  return value
}
