import { BadRequestException } from "@nestjs/common"

import {
  ActionPlanPolicyService,
  type DecisionReportRecommendationSet
} from "./action-plan-policy.service"

const catalog: DecisionReportRecommendationSet = {
  recommendations: [
    {
      allowedMethodIds: ["mark", "drop"],
      defaultMethodId: "mark",
      id: "rec_dup_1",
      kind: "DUPLICATE_REMOVAL"
    },
    {
      allowedMethodIds: ["group_median", "constant"],
      defaultMethodId: "group_median",
      id: "rec_imp_1",
      kind: "MISSING_VALUE_IMPUTATION"
    },
    {
      alwaysRequiresApproval: true,
      defaultMethodId: "redact",
      id: "rec_pii_1",
      kind: "PII_REDACTION",
      requiredApproverRole: "RISK_OFFICER"
    },
    {
      blocked: true,
      defaultMethodId: "auto_correct",
      id: "rec_label_blocked",
      kind: "LABEL_CORRECTION"
    }
  ]
}

describe("ActionPlanPolicyService", () => {
  const service = new ActionPlanPolicyService()

  describe("resolveSelections", () => {
    it("returns selected recommendations with default methods when no override is provided", () => {
      const { resolved, catalogApprovalRoles } = service.resolveSelections(
        ["rec_dup_1"],
        undefined,
        catalog
      )
      expect(resolved).toEqual([
        { id: "rec_dup_1", kind: "DUPLICATE_REMOVAL", methodId: "mark" }
      ])
      expect(catalogApprovalRoles).toEqual([])
    })

    it("applies a method override when the method is in allowedMethodIds", () => {
      const { resolved } = service.resolveSelections(
        ["rec_imp_1"],
        [{ methodId: "constant", recommendationId: "rec_imp_1" }],
        catalog
      )
      expect(resolved[0].methodId).toBe("constant")
    })

    it("rejects an override that picks a method outside allowedMethodIds", () => {
      try {
        service.resolveSelections(
          ["rec_imp_1"],
          [
            {
              methodId: "secret_algo",
              recommendationId: "rec_imp_1"
            }
          ],
          catalog
        )
        throw new Error("expected throw")
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException)
        if (error instanceof BadRequestException) {
          const response = error.getResponse() as { code?: string }
          expect(response.code).toBe("METHOD_NOT_ALLOWED")
        }
      }
    })

    it("rejects selections that include a blocked recommendation", () => {
      try {
        service.resolveSelections(["rec_label_blocked"], undefined, catalog)
        throw new Error("expected throw")
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException)
        if (error instanceof BadRequestException) {
          const response = error.getResponse() as { code?: string }
          expect(response.code).toBe("RECOMMENDATION_BLOCKED")
        }
      }
    })

    it("rejects unknown recommendation ids", () => {
      expect(() =>
        service.resolveSelections(["rec_unknown"], undefined, catalog)
      ).toThrow(BadRequestException)
    })

    it("rejects duplicates in the selection", () => {
      expect(() =>
        service.resolveSelections(
          ["rec_dup_1", "rec_dup_1"],
          undefined,
          catalog
        )
      ).toThrow(BadRequestException)
    })

    it("propagates catalog-level approver role for always-approval recs", () => {
      const { catalogApprovalRoles, resolved } = service.resolveSelections(
        ["rec_dup_1", "rec_pii_1"],
        undefined,
        catalog
      )
      expect(resolved.map(r => r.id)).toEqual(["rec_dup_1", "rec_pii_1"])
      expect(catalogApprovalRoles).toEqual(["RISK_OFFICER"])
    })
  })

  describe("decideApproval", () => {
    it("PII recommendations always require RISK_OFFICER approval", () => {
      const { requiredRole, requiresApproval } = service.decideApproval({
        catalogApprovalRoles: ["RISK_OFFICER"],
        policyVersion: "mvp_safe_v1",
        recommendations: [
          { id: "rec_pii_1", kind: "PII_REDACTION", methodId: "redact" }
        ],
        riskProfile: "MVP_SAFE"
      })
      expect(requiresApproval).toBe(true)
      expect(requiredRole).toBe("RISK_OFFICER")
    })

    it("BANKING_STRICT projects require DATA_STEWARD approval for any data-quality plan", () => {
      const { requiredRole, requiresApproval } = service.decideApproval({
        catalogApprovalRoles: [],
        policyVersion: "banking_strict_v1",
        recommendations: [
          {
            id: "rec_dup_1",
            kind: "DUPLICATE_REMOVAL",
            methodId: "mark"
          }
        ],
        riskProfile: "BANKING_STRICT"
      })
      expect(requiresApproval).toBe(true)
      expect(requiredRole).toBe("DATA_STEWARD")
    })

    it("MVP_SAFE plans without privacy or quality kinds are auto-approved", () => {
      const { requiredRole, requiresApproval } = service.decideApproval({
        catalogApprovalRoles: [],
        policyVersion: "mvp_safe_v1",
        recommendations: [
          { id: "rec_simple", kind: "SCHEMA_NORMALIZATION", methodId: "auto" }
        ],
        riskProfile: "MVP_SAFE"
      })
      expect(requiresApproval).toBe(false)
      expect(requiredRole).toBeNull()
    })
  })

  describe("computeConfigHash", () => {
    it("is deterministic and order-independent", () => {
      const a = service.computeConfigHash({
        policyVersion: "v1",
        selections: [
          { id: "rec_b", kind: null, methodId: "m1" },
          { id: "rec_a", kind: null, methodId: "m2" }
        ],
        sourceDatasetVersionId: "dv_1",
        targetVersionName: "v2"
      })
      const b = service.computeConfigHash({
        policyVersion: "v1",
        selections: [
          { id: "rec_a", kind: null, methodId: "m2" },
          { id: "rec_b", kind: null, methodId: "m1" }
        ],
        sourceDatasetVersionId: "dv_1",
        targetVersionName: "v2"
      })
      expect(a).toBe(b)
    })

    it("changes when method override changes", () => {
      const original = service.computeConfigHash({
        policyVersion: "v1",
        selections: [{ id: "rec_a", kind: null, methodId: "m1" }],
        sourceDatasetVersionId: "dv_1"
      })
      const tweaked = service.computeConfigHash({
        policyVersion: "v1",
        selections: [{ id: "rec_a", kind: null, methodId: "m2" }],
        sourceDatasetVersionId: "dv_1"
      })
      expect(original).not.toBe(tweaked)
    })
  })
})
