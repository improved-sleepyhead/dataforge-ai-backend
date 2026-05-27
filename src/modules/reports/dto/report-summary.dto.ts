/**
 * Frontend-facing report DTOs (PRD §3.4 / §11.2). Backend never returns raw
 * Parquet/JSONL payloads here; only metadata refs and a small summary
 * derived from the immutable report artifact.
 *
 * `sourceArtifactSha256` is included so the frontend can verify cache
 * consistency without re-fetching the original artifact.
 */

export interface ReportArtifactRefDto {
  /** Artifact id; null when the artifact is restricted and the caller
   * does not have permission to read it. */
  artifactId: null | string
  /** Artifact kind from the registry. Always present, even for restricted
   * refs, so the frontend can render a badge "REVIEW_QUEUE / restricted". */
  kind: string
  /** Schema version reported by Python; null when unknown. */
  schemaVersion: null | string
  /** True when the caller lacks permission to read this restricted artifact.
   * The frontend shows a redacted badge with no signed download. */
  restricted: boolean
  /** True when the caller is allowed to request a signed download URL. */
  signedDownloadAvailable: boolean
}

export interface ReportSummaryEnvelopeDto {
  /** UI-friendly summary derived from the immutable report artifact. The
   * shape is open; backend only guarantees no raw PII. */
  summary: null | Record<string, unknown>
  /** Identity of the artifact the summary was derived from. */
  sourceArtifactId: null | string
  /** Hash of the source artifact for cache consistency. */
  sourceArtifactSha256: null | string
}

export interface DatasetVersionLatestReportResponseDto {
  datasetVersionId: string
  /** Highest-priority report artifact summary (DATAFORGE_REPORT preferred,
   * DECISION_REPORT fallback) — already filtered by visibility. */
  report: null | (ReportSummaryEnvelopeDto & ReportArtifactRefDto)
  /** Lightweight refs for the rest of the analyze artifact set. */
  artifacts: ReportArtifactRefDto[]
}

export interface DatasetVersionRecommendationsResponseDto {
  datasetVersionId: string
  recommendations: null | (ReportSummaryEnvelopeDto & ReportArtifactRefDto)
}

export interface DatasetVersionReviewQueuesResponseDto {
  datasetVersionId: string
  reviewQueues: ReviewQueueRefDto[]
}

export interface ReviewQueueRefDto extends ReportArtifactRefDto {
  /** Optional summary, e.g. counts per category, per the immutable artifact. */
  summary: null | Record<string, unknown>
  sourceArtifactSha256: null | string
}
