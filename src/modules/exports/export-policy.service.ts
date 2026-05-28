import { Injectable } from "@nestjs/common"

import { DatasetVersionState } from "../datasets/dataset-version-state-machine"

/**
 * ExportPolicyService computes export eligibility (PRD §3.9 / §17).
 *
 * Eligibility rules (MVP):
 *   - Source DatasetVersion must be APPROVED, TRAINING_READY or EXPORTED.
 *   - Versions in REVIEW_REQUIRED, CANDIDATE, RAW, PROFILED, VALIDATING,
 *     VALIDATION_FAILED, FAILED, REJECTED, SUPERSEDED or ARCHIVED are blocked.
 *   - Export format must be in the supported allow-list. Unknown formats
 *     are rejected with stable EXPORT_FORMAT_NOT_ALLOWED.
 *
 * The policy returns a stable code (EXPORT_BLOCKED / EXPORT_FORMAT_NOT_ALLOWED)
 * plus a human-friendly reason that the controller layer surfaces via
 * ErrorResponse. Hard policy blockers (PII redaction, banking strict gates)
 * are captured separately via DatasetWorkflowPermissionService and are not
 * duplicated here.
 */
export const SUPPORTED_EXPORT_FORMATS = [
  "PARQUET_JSONL_MANIFEST",
  "PARQUET",
  "JSONL",
  "CSV"
] as const

export type SupportedExportFormat = (typeof SUPPORTED_EXPORT_FORMATS)[number]

const EXPORT_ELIGIBLE_STATES: ReadonlySet<DatasetVersionState> = new Set([
  DatasetVersionState.APPROVED,
  DatasetVersionState.TRAINING_READY,
  DatasetVersionState.EXPORTED
])

export type ExportEligibilityCode =
  | "EXPORT_BLOCKED"
  | "EXPORT_FORMAT_NOT_ALLOWED"

export interface ExportEligibilityDecision {
  allowed: boolean
  code?: ExportEligibilityCode
  reason?: string
}

@Injectable()
export class ExportPolicyService {
  /**
   * Returns an `allowed` decision when both the version state and the export
   * format are eligible. Hard blockers (validation gates, role-based
   * approval) are NOT modelled here — those go through
   * DatasetWorkflowPermissionService.canCreateExport. This method only
   * captures policy-driven reasons that show up in API responses.
   */
  evaluate(input: {
    exportFormat: string
    versionState: DatasetVersionState
  }): ExportEligibilityDecision {
    if (!this.isFormatSupported(input.exportFormat)) {
      return {
        allowed: false,
        code: "EXPORT_FORMAT_NOT_ALLOWED",
        reason: `Export format ${input.exportFormat} is not supported.`
      }
    }
    if (!EXPORT_ELIGIBLE_STATES.has(input.versionState)) {
      return {
        allowed: false,
        code: "EXPORT_BLOCKED",
        reason: `Dataset version in ${input.versionState} is not eligible for export.`
      }
    }
    return { allowed: true }
  }

  isFormatSupported(format: string): format is SupportedExportFormat {
    return (SUPPORTED_EXPORT_FORMATS as readonly string[]).includes(format)
  }
}
