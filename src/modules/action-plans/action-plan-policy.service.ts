import { createHash } from "node:crypto"

import { BadRequestException, Injectable } from "@nestjs/common"

import type { MethodOverrideDto } from "./dto/preview-action-plan.dto"

/**
 * Recommendation entry as stored in DecisionReport metadata.summary
 * (PRD §3.4 / §11.2). The exact schema lives in dataforgeai-contracts; this
 * service only relies on a few well-known keys.
 */
export interface RecommendationCatalogEntry {
  id: string
  /** Optional list of allowed method ids the user may pick via override. */
  allowedMethodIds?: readonly string[]
  /** Default method id if the user does not override. */
  defaultMethodId?: string
  /** Stable kind ("DUPLICATE_REMOVAL", "PII_REDACTION", ...). Used to derive
   * approval requirements. */
  kind?: string
  /** True when the recommendation is blocked or disabled and must not be
   * selected. */
  blocked?: boolean
  /** True when applying the recommendation always requires approval. */
  alwaysRequiresApproval?: boolean
  /** Approver role that must decide. */
  requiredApproverRole?: string
}

export interface DecisionReportRecommendationSet {
  recommendations: RecommendationCatalogEntry[]
}

export interface ResolvedRecommendation {
  id: string
  methodId: string
  kind: null | string
}

export interface ApprovalDecisionInput {
  policyVersion: string
  riskProfile: string
  recommendations: readonly ResolvedRecommendation[]
  /** Catalog-level forced approval flags (derived from the source set). */
  catalogApprovalRoles: readonly string[]
}

export interface ApprovalDecisionResult {
  requiredRole: null | string
  requiresApproval: boolean
}

const PRIVACY_KINDS: ReadonlySet<string> = new Set([
  "PII_REDACTION",
  "PRIVACY_REDACTION",
  "PII_MASKING",
  "SYNTHETIC_PII"
])

const DATA_QUALITY_KINDS: ReadonlySet<string> = new Set([
  "DUPLICATE_REMOVAL",
  "MISSING_VALUE_IMPUTATION",
  "OUTLIER_FILTER",
  "LABEL_CORRECTION"
])

/**
 * ActionPlanPolicyService is the deterministic gate that the preview flow
 * runs after Python returns its computed ActionPlan artifact. It:
 *
 *   - rejects selections that reference unknown or blocked recommendations;
 *   - rejects method overrides that pick a method not in the recommendation's
 *     allowedMethodIds list;
 *   - resolves each recommendation to (id, methodId, kind);
 *   - decides whether the resulting plan requires approval and which role;
 *   - computes a deterministic configHash so a later mutation invalidates
 *     any earlier approval (PRD §3.5 / §8.3).
 */
@Injectable()
export class ActionPlanPolicyService {
  resolveSelections(
    selectedIds: readonly string[],
    overrides: readonly MethodOverrideDto[] | undefined,
    catalog: DecisionReportRecommendationSet
  ): {
    catalogApprovalRoles: readonly string[]
    resolved: readonly ResolvedRecommendation[]
  } {
    const catalogById = new Map<string, RecommendationCatalogEntry>(
      catalog.recommendations.map(entry => [entry.id, entry])
    )
    const overrideMap = new Map<string, string>(
      (overrides ?? []).map(o => [o.recommendationId, o.methodId])
    )
    const seen = new Set<string>()
    const resolved: ResolvedRecommendation[] = []
    const catalogApprovalRoles: string[] = []
    for (const id of selectedIds) {
      if (seen.has(id)) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: `Duplicate recommendation id ${id} in selection.`
        })
      }
      seen.add(id)
      const entry = catalogById.get(id)
      if (!entry) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: `Recommendation ${id} is not present in the source decision report.`
        })
      }
      if (entry.blocked === true) {
        throw new BadRequestException({
          code: "RECOMMENDATION_BLOCKED",
          details: { recommendationId: id },
          message: `Recommendation ${id} is blocked and cannot be selected.`
        })
      }
      const requestedMethod = overrideMap.get(id)
      const methodId = requestedMethod ?? entry.defaultMethodId ?? null
      if (methodId === null) {
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: `Recommendation ${id} has no default method and no override was provided.`
        })
      }
      if (
        requestedMethod !== undefined &&
        Array.isArray(entry.allowedMethodIds) &&
        entry.allowedMethodIds.length > 0 &&
        !entry.allowedMethodIds.includes(requestedMethod)
      ) {
        throw new BadRequestException({
          code: "METHOD_NOT_ALLOWED",
          details: {
            allowedMethodIds: entry.allowedMethodIds,
            methodId: requestedMethod,
            recommendationId: id
          },
          message: `Method ${requestedMethod} is not allowed for recommendation ${id}.`
        })
      }
      resolved.push({ id, kind: entry.kind ?? null, methodId })
      if (
        entry.alwaysRequiresApproval &&
        typeof entry.requiredApproverRole === "string" &&
        entry.requiredApproverRole.length > 0
      ) {
        catalogApprovalRoles.push(entry.requiredApproverRole)
      }
    }
    if (resolved.length === 0) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "selectedRecommendationIds must contain at least one entry."
      })
    }
    return { catalogApprovalRoles, resolved }
  }

  decideApproval(input: ApprovalDecisionInput): ApprovalDecisionResult {
    const kinds = new Set<string>(
      input.recommendations
        .map(r => r.kind)
        .filter((k): k is string => typeof k === "string" && k.length > 0)
    )
    const hasPrivacy = [...kinds].some(k => PRIVACY_KINDS.has(k))
    const hasQuality = [...kinds].some(k => DATA_QUALITY_KINDS.has(k))

    if (input.catalogApprovalRoles.includes("RISK_OFFICER") || hasPrivacy) {
      return { requiredRole: "RISK_OFFICER", requiresApproval: true }
    }
    if (
      input.riskProfile === "BANKING_STRICT" ||
      input.catalogApprovalRoles.includes("DATA_STEWARD") ||
      hasQuality
    ) {
      return { requiredRole: "DATA_STEWARD", requiresApproval: true }
    }
    return { requiredRole: null, requiresApproval: false }
  }

  computeConfigHash(input: {
    policyVersion: string
    selections: readonly ResolvedRecommendation[]
    sourceDatasetVersionId: string
    targetVersionName?: string
  }): string {
    // Stable, deterministic ordering: sort by recommendationId so the same
    // selection regardless of input order produces the same hash. Any
    // change to method or selection or policy invalidates earlier approval.
    const sorted = [...input.selections]
      .map(s => ({ id: s.id, kind: s.kind, methodId: s.methodId }))
      .sort((a, b) => a.id.localeCompare(b.id))
    const payload = JSON.stringify({
      policyVersion: input.policyVersion,
      selections: sorted,
      sourceDatasetVersionId: input.sourceDatasetVersionId,
      targetVersionName: input.targetVersionName ?? null
    })
    return createHash("sha256").update(payload).digest("hex")
  }
}
