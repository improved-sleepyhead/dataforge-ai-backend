/**
 * Backend policy for artifacts received from the Python status bridge
 * (PRD §6.5 Artifact reference validation).
 *
 * Two responsibilities:
 *
 *   1. allowedArtifactKindsForJobType — only permit artifact kinds that match
 *      the jobType. ANALYZE_ONLY for example must never produce
 *      PREPARED_DATASET / EXPORT_PACKAGE artifacts.
 *
 *   2. resolveArtifactVisibility — backend assigns visibility itself; we do
 *      not blindly trust the visibility advertised by Python.
 */

export const PlatformJobTypeForPolicy = {
  ANALYZE_ONLY: "ANALYZE_ONLY",
  APPLY_SELECTED_ACTIONS: "APPLY_SELECTED_ACTIONS",
  EXPORT_DATASET: "EXPORT_DATASET",
  IMPORT_REVIEW_RESULTS: "IMPORT_REVIEW_RESULTS",
  PREVIEW_ACTION_PLAN: "PREVIEW_ACTION_PLAN",
  SYNC_CAPABILITIES: "SYNC_CAPABILITIES"
} as const

export type PlatformJobTypeForPolicyName =
  (typeof PlatformJobTypeForPolicy)[keyof typeof PlatformJobTypeForPolicy]

const ANALYZE_KINDS: readonly string[] = [
  "RAW_MANIFEST",
  "VALIDATED_MANIFEST",
  "TABULAR_PROFILE_REPORT",
  "TEXT_OCR_PROFILE_REPORT",
  "OBJECT_ANALYTICS_PASSPORTS",
  "EVIDENCE_BUNDLE",
  "DECISION_REPORT",
  "RECOMMENDED_ACTIONS",
  "REVIEW_QUEUE",
  "DATAFORGE_REPORT",
  "DATASET_CARD",
  "LINEAGE",
  "PREDICTION_MANIFEST",
  "PREDICTION_VALIDATION_REPORT",
  "MODEL_ERROR_ANALYSIS_REPORT",
  "AMBIGUOUS_OBJECT_CANDIDATES",
  "PROBABLE_LABEL_ERROR_CANDIDATES"
]

const PREVIEW_KINDS: readonly string[] = [
  "ACTION_PLAN",
  "DECISION_REPORT",
  "RECOMMENDED_ACTIONS"
]

const APPLY_KINDS: readonly string[] = [
  "ACTION_PLAN",
  "PREPARED_DATASET",
  "SYNTHETIC_DATASET",
  "DATASET_CARD",
  "LINEAGE",
  "EVIDENCE_BUNDLE",
  "DATAFORGE_REPORT",
  "DECISION_REPORT",
  "MODEL_IMPACT_REPORT"
]

const EXPORT_KINDS: readonly string[] = [
  "EXPORT_PACKAGE",
  "DATASET_CARD",
  "LINEAGE"
]

const IMPORT_REVIEW_KINDS: readonly string[] = [
  "REVIEW_QUEUE",
  "DECISION_REPORT"
]

const SYNC_CAPABILITIES_KINDS: readonly string[] = []

const KIND_BY_JOB_TYPE: Readonly<
  Record<PlatformJobTypeForPolicyName, ReadonlySet<string>>
> = Object.freeze({
  [PlatformJobTypeForPolicy.ANALYZE_ONLY]: new Set(ANALYZE_KINDS),
  [PlatformJobTypeForPolicy.APPLY_SELECTED_ACTIONS]: new Set(APPLY_KINDS),
  [PlatformJobTypeForPolicy.EXPORT_DATASET]: new Set(EXPORT_KINDS),
  [PlatformJobTypeForPolicy.IMPORT_REVIEW_RESULTS]: new Set(
    IMPORT_REVIEW_KINDS
  ),
  [PlatformJobTypeForPolicy.PREVIEW_ACTION_PLAN]: new Set(PREVIEW_KINDS),
  [PlatformJobTypeForPolicy.SYNC_CAPABILITIES]: new Set(SYNC_CAPABILITIES_KINDS)
})

/**
 * Returns true when an artifact of `kind` is allowed for `jobType` outputs.
 * Unknown kinds and unknown job types fall back to false (deny by default).
 */
export function isArtifactKindAllowedForJobType(
  jobType: string,
  kind: string
): boolean {
  const normalized = jobType as PlatformJobTypeForPolicyName
  const allowed = KIND_BY_JOB_TYPE[normalized]
  if (!allowed) return false
  return allowed.has(kind)
}

const PRIVACY_RESTRICTED_KINDS: ReadonlySet<string> = new Set([
  "PROBABLE_LABEL_ERROR_CANDIDATES",
  "AMBIGUOUS_OBJECT_CANDIDATES"
])

const RESTRICTED_KINDS: ReadonlySet<string> = new Set([
  "EVIDENCE_BUNDLE",
  "DECISION_REPORT",
  "REVIEW_QUEUE",
  "PREPARED_DATASET",
  "SYNTHETIC_DATASET",
  "EXPORT_PACKAGE",
  "MODEL_IMPACT_REPORT",
  "MODEL_ERROR_ANALYSIS_REPORT"
])

/**
 * Backend assigns artifact visibility independently of any value Python sends.
 * Privacy-sensitive artifacts go to PRIVACY_RESTRICTED, internal raw outputs
 * with sensitive content go to RESTRICTED, manifests and lightweight UI
 * summaries stay PUBLIC_WITHIN_PROJECT.
 */
export function resolveArtifactVisibility(
  kind: string
): "PRIVACY_RESTRICTED" | "PUBLIC_WITHIN_PROJECT" | "RESTRICTED" {
  if (PRIVACY_RESTRICTED_KINDS.has(kind)) return "PRIVACY_RESTRICTED"
  if (RESTRICTED_KINDS.has(kind)) return "RESTRICTED"
  return "PUBLIC_WITHIN_PROJECT"
}
