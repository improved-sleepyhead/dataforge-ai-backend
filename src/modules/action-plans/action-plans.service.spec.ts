/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { BadRequestException, ForbiddenException } from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ArtifactScopeValidator } from "../artifacts/artifact-scope.validator"
import { DatasetVersionState } from "../datasets/dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "../datasets/policies/dataset-workflow-permission.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { ActionPlanPolicyService } from "./action-plan-policy.service"
import { ActionPlanStatus } from "./action-plan-state-machine"
import { ActionPlansService } from "./action-plans.service"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"
const BUCKET = "dataforgeai-artifacts"
const VERSION_PREFIX = `orgs/${ORG_ID}/projects/${PROJECT_ID}/datasets/${DATASET_ID}/versions/${VERSION_ID}`

const project: ProjectRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud",
  organizationId: ORG_ID,
  policyVersion: "banking_strict_v1",
  riskProfile: "BANKING_STRICT",
  slug: "fraud",
  updatedAt: "2026-05-27T00:00:00.000Z"
}
const dataset: DatasetRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  domain: null,
  id: DATASET_ID,
  modalities: ["tabular"],
  name: "Tx",
  primaryTaskType: "classification",
  projectId: PROJECT_ID,
  riskProfile: "BANKING_STRICT",
  slug: "tx",
  status: "ACTIVE",
  targetLabel: null,
  updatedAt: "2026-05-27T00:00:00.000Z"
}

function buildVersion(
  state: DatasetVersionState = DatasetVersionState.PROFILED
): DatasetVersionRecord {
  return {
    createdAt: "2026-05-27T00:00:00.000Z",
    createdByJobId: null,
    createdByUserId: "user_uploader",
    datasetId: DATASET_ID,
    decisionPolicyVersion: null,
    id: VERSION_ID,
    inputManifestHash: null,
    outputManifestHash: null,
    parentVersionId: null,
    policyVersion: null,
    sourceActionPlanId: null,
    state,
    summary: null,
    updatedAt: "2026-05-27T00:00:00.000Z",
    versionName: "v1"
  }
}

const decisionReportArtifact = {
  bucket: BUCKET,
  contentType: "application/json",
  createdAt: "2026-05-27T01:00:00.000Z",
  datasetId: DATASET_ID,
  datasetVersionId: VERSION_ID,
  id: "art_decision",
  isImmutable: true,
  kind: "DECISION_REPORT",
  metadata: {
    summary: {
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
          defaultMethodId: "auto",
          id: "rec_blocked",
          kind: "LABEL_CORRECTION"
        },
        {
          defaultMethodId: "auto",
          id: "rec_schema_1",
          kind: "SCHEMA_NORMALIZATION"
        }
      ]
    }
  },
  objectKey: `${VERSION_PREFIX}/decision_report.json`,
  organizationId: ORG_ID,
  platformJobId: "pj_1",
  projectId: PROJECT_ID,
  schemaVersion: "decision_report.v1",
  sha256: "abc123",
  uri: `s3://${BUCKET}/${VERSION_PREFIX}/decision_report.json`,
  visibility: "RESTRICTED"
}

const memberMembership: MembershipRecord = {
  id: "m_member",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.ML_ENGINEER,
  userId: "user_member"
}
const memberUser: CurrentUserPayload = {
  email: "ml@example.test",
  id: "user_member",
  role: GlobalRole.ML_ENGINEER
}
const viewerUser: CurrentUserPayload = {
  email: "viewer@example.test",
  id: "user_viewer",
  role: GlobalRole.VIEWER
}

interface ActionPlanRow {
  actionPlanArtifactId: string
  approvalRequestId: null | string
  configHash: string
  createdAt: string
  createdByUserId: string
  datasetId: string
  decisionReportArtifactId: null | string
  id: string
  methodOverrides: null | unknown[]
  policyVersion: string
  projectId: string
  requiredApproverRole: null | string
  requiresApproval: boolean
  riskSummary: null | Record<string, unknown>
  selectedRecommendationIds: string[]
  sourceDatasetVersionId: string
  status: string
  targetDatasetVersionId: null | string
  targetVersionName: null | string
  updatedAt: string
  validationGates: null | Record<string, unknown>
}

interface ArtifactRow {
  bucket: string
  contentType: null | string
  datasetId: null | string
  datasetVersionId: null | string
  id: string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  objectKey: string
  organizationId: string
  platformJobId: null | string
  projectId: string
  schemaVersion: null | string
  sha256: null | string
  uri: string
  visibility: string
}

function setUp(
  options: {
    decisionReport?: typeof decisionReportArtifact | null
    memberships?: MembershipRecord[]
    versionState?: DatasetVersionState
  } = {}
) {
  const versions = new Map<string, DatasetVersionRecord>()
  versions.set(
    VERSION_ID,
    buildVersion(options.versionState ?? DatasetVersionState.PROFILED)
  )
  const memberships: MembershipRecord[] = options.memberships ?? [
    memberMembership
  ]
  const audits: { eventType: string; entityId: string }[] = []
  const decisionReport =
    options.decisionReport === undefined
      ? decisionReportArtifact
      : options.decisionReport
  const artifacts = new Map<string, ArtifactRow>()
  if (decisionReport) artifacts.set(decisionReport.id, decisionReport)
  const plans: ActionPlanRow[] = []

  type PrismaStub = any
  const prisma: PrismaStub = {
    $transaction: jest.fn(<T>(fn: (tx: PrismaStub) => Promise<T>) =>
      fn(prisma)
    ),
    actionPlanRecord: {
      create: jest.fn(({ data }: { data: Partial<ActionPlanRow> }) => {
        const row: ActionPlanRow = {
          actionPlanArtifactId: data.actionPlanArtifactId,
          approvalRequestId: data.approvalRequestId ?? null,
          configHash: data.configHash,
          createdAt: new Date().toISOString(),
          createdByUserId: data.createdByUserId,
          datasetId: data.datasetId,
          decisionReportArtifactId: data.decisionReportArtifactId ?? null,
          id: `ap_${plans.length + 1}`,
          methodOverrides: data.methodOverrides ?? null,
          policyVersion: data.policyVersion,
          projectId: data.projectId,
          requiredApproverRole: data.requiredApproverRole ?? null,
          requiresApproval: Boolean(data.requiresApproval),
          riskSummary: data.riskSummary ?? null,
          selectedRecommendationIds: Array.isArray(
            data.selectedRecommendationIds
          )
            ? data.selectedRecommendationIds
            : [],
          sourceDatasetVersionId: data.sourceDatasetVersionId,
          status: data.status ?? ActionPlanStatus.DRAFT,
          targetDatasetVersionId: data.targetDatasetVersionId ?? null,
          targetVersionName: data.targetVersionName ?? null,
          updatedAt: new Date().toISOString(),
          validationGates: data.validationGates ?? null
        }
        plans.push(row)
        return Promise.resolve(row)
      }),
      findMany: jest.fn(
        ({
          where
        }: {
          where: {
            sourceDatasetVersionId: string
            status?: { in: string[] }
          }
        }) =>
          Promise.resolve(
            plans.filter(
              p =>
                p.sourceDatasetVersionId === where.sourceDatasetVersionId &&
                (where.status?.in.includes(p.status) ?? true)
            )
          )
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(plans.find(p => p.id === where.id) ?? null)
      ),
      update: jest.fn(
        ({
          data,
          where
        }: {
          data: Partial<ActionPlanRow>
          where: { id: string }
        }) => {
          const idx = plans.findIndex(p => p.id === where.id)
          if (idx === -1) throw new Error(`plan ${where.id} not found`)
          plans[idx] = {
            ...plans[idx],
            ...data,
            updatedAt: new Date().toISOString()
          }
          return Promise.resolve(plans[idx])
        }
      )
    },
    artifact: {
      create: jest.fn(({ data }: { data: Omit<ArtifactRow, "id"> }) => {
        const id = `art_${artifacts.size + 1}`
        const row: ArtifactRow = { ...data, id }
        artifacts.set(id, row)
        return Promise.resolve(row)
      }),
      findFirst: jest.fn(
        ({ where }: { where: { datasetVersionId: string; kind: string } }) => {
          const found = [...artifacts.values()].find(
            a =>
              a.datasetVersionId === where.datasetVersionId &&
              a.kind === where.kind
          )
          return Promise.resolve(found ?? null)
        }
      ),
      findUnique: jest.fn(
        ({
          where
        }: {
          where: {
            bucket_objectKey: { bucket: string; objectKey: string }
          }
        }) => {
          const target = where.bucket_objectKey
          const found = [...artifacts.values()].find(
            a => a.bucket === target.bucket && a.objectKey === target.objectKey
          )
          return Promise.resolve(found ?? null)
        }
      )
    },
    auditEvent: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        audits.push({
          entityId: data.entityId as string,
          eventType: data.eventType as string
        })
        return Promise.resolve({ id: "audit_x" })
      })
    },
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(versions.get(where.id) ?? null)
      )
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const userId = where.userId as string
        if (where.projectId === null) {
          return Promise.resolve(
            memberships.filter(m => m.projectId === null && m.userId === userId)
          )
        }
        if (typeof where.projectId === "string") {
          return Promise.resolve(
            memberships.filter(
              m => m.projectId === where.projectId && m.userId === userId
            )
          )
        }
        return Promise.resolve(memberships.filter(m => m.userId === userId))
      })
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? project : null)
      )
    }
  }

  const projectPermissions = new ProjectWorkspacePermissionService(
    prisma as ConstructorParameters<typeof ProjectWorkspacePermissionService>[0]
  )
  const workflowPermissions = new DatasetWorkflowPermissionService(
    projectPermissions
  )
  const policy = new ActionPlanPolicyService()
  const objectStorage = { getDefaultBucket: () => BUCKET }
  const service = new ActionPlansService(
    new ArtifactScopeValidator(),
    objectStorage as ConstructorParameters<typeof ActionPlansService>[1],
    policy,
    prisma as ConstructorParameters<typeof ActionPlansService>[3],
    projectPermissions,
    workflowPermissions
  )
  return { artifacts, audits, plans, prisma, service, versions }
}

describe("ActionPlansService.preview", () => {
  it("creates ActionPlanRecord(DRAFT) when no approval is required and registers an immutable ACTION_PLAN artifact", async () => {
    // SCHEMA_NORMALIZATION is neither privacy nor data-quality -> auto-approved.
    const originalPolicy = project.policyVersion
    const originalRisk = project.riskProfile
    project.policyVersion = "mvp_safe_v1"
    project.riskProfile = "MVP_SAFE"
    try {
      const { artifacts, plans, service, versions } = setUp()

      const dto = await service.preview(
        VERSION_ID,
        {
          selectedRecommendationIds: ["rec_schema_1"],
          targetVersionName: "v2_clean"
        },
        memberUser
      )

      expect(plans).toHaveLength(1)
      expect(dto.status).toBe(ActionPlanStatus.DRAFT)
      expect(dto.requiresApproval).toBe(false)
      expect(dto.requiredApproverRole).toBeNull()
      expect(dto.configHash).toMatch(/^[a-f0-9]{64}$/)
      expect(dto.targetVersionName).toBe("v2_clean")
      expect(dto.decisionReportArtifactId).toBe("art_decision")
      // Source DatasetVersion is not mutated.
      expect(versions.get(VERSION_ID)?.state).toBe(DatasetVersionState.PROFILED)

      const planArtifact = [...artifacts.values()].find(
        a => a.kind === "ACTION_PLAN"
      )
      expect(planArtifact).toBeDefined()
      expect(planArtifact?.isImmutable).toBe(true)
      expect(planArtifact?.objectKey).toMatch(
        /action_plans\/[a-f0-9]{64}\.json$/
      )
      expect(planArtifact?.visibility).toBe("RESTRICTED")
    } finally {
      project.policyVersion = originalPolicy
      project.riskProfile = originalRisk
    }
  })

  it("creates REQUIRES_APPROVAL plan with RISK_OFFICER when PII recommendations are selected", async () => {
    const { plans, service } = setUp()
    const dto = await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_pii_1"] },
      memberUser
    )
    expect(dto.status).toBe(ActionPlanStatus.REQUIRES_APPROVAL)
    expect(dto.requiresApproval).toBe(true)
    expect(dto.requiredApproverRole).toBe("RISK_OFFICER")
    expect(plans).toHaveLength(1)
  })

  it("BANKING_STRICT projects require DATA_STEWARD approval for data-quality plans", async () => {
    const { service } = setUp()
    const dto = await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_dup_1"] },
      memberUser
    )
    expect(dto.requiresApproval).toBe(true)
    expect(dto.requiredApproverRole).toBe("DATA_STEWARD")
  })

  it("rejects method overrides that pick a method not in allowedMethodIds", async () => {
    const { service } = setUp()
    await expect(
      service.preview(
        VERSION_ID,
        {
          methodOverrides: [
            { methodId: "secret_method", recommendationId: "rec_imp_1" }
          ],
          selectedRecommendationIds: ["rec_imp_1"]
        },
        memberUser
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("rejects selections that include a blocked recommendation", async () => {
    const { service } = setUp()
    await expect(
      service.preview(
        VERSION_ID,
        { selectedRecommendationIds: ["rec_blocked"] },
        memberUser
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("rejects preview when no DECISION_REPORT artifact is registered", async () => {
    const { service } = setUp({ decisionReport: null })
    await expect(
      service.preview(
        VERSION_ID,
        { selectedRecommendationIds: ["rec_dup_1"] },
        memberUser
      )
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it("rejects preview when DatasetVersion is not in PROFILED/REVIEW_REQUIRED state", async () => {
    const { service } = setUp({ versionState: DatasetVersionState.RAW })
    await expect(
      service.preview(
        VERSION_ID,
        { selectedRecommendationIds: ["rec_dup_1"] },
        memberUser
      )
    ).rejects.toBeInstanceOf(Error)
  })

  it("rejects preview for users without dataset:analyze / preview permission (VIEWER)", async () => {
    const { service } = setUp({
      memberships: [
        {
          id: "m_viewer",
          organizationId: ORG_ID,
          projectId: PROJECT_ID,
          role: GlobalRole.VIEWER,
          userId: viewerUser.id
        }
      ]
    })
    await expect(
      service.preview(
        VERSION_ID,
        { selectedRecommendationIds: ["rec_dup_1"] },
        viewerUser
      )
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("supersedes a previous DRAFT plan when a new preview produces a different configHash", async () => {
    const { plans, service } = setUp()
    await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_dup_1"] },
      memberUser
    )
    await service.preview(
      VERSION_ID,
      {
        methodOverrides: [{ methodId: "drop", recommendationId: "rec_dup_1" }],
        selectedRecommendationIds: ["rec_dup_1"]
      },
      memberUser
    )
    expect(plans).toHaveLength(2)
    expect(plans[0].status).toBe(ActionPlanStatus.SUPERSEDED)
    expect(plans[1].status).not.toBe(ActionPlanStatus.SUPERSEDED)
  })

  it("re-running preview with the same configHash leaves the existing plan untouched", async () => {
    const { plans, service } = setUp()
    await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_dup_1"] },
      memberUser
    )
    await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_dup_1"] },
      memberUser
    )
    expect(plans).toHaveLength(2)
    // Both plans have the same configHash and are non-superseded; the
    // supersede-on-different-hash path is not triggered.
    expect(plans[0].status).not.toBe(ActionPlanStatus.SUPERSEDED)
  })

  it("writes ACTION_PLAN_PREVIEWED audit event with sanitized metadata", async () => {
    const { audits, plans, service } = setUp()
    await service.preview(
      VERSION_ID,
      { selectedRecommendationIds: ["rec_dup_1"] },
      memberUser
    )
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      entityId: plans[0].id,
      eventType: "ACTION_PLAN_PREVIEWED"
    })
  })
})
