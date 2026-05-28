/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment */
/**
 * Backend E2E happy path (TASK-030).
 *
 * Coverage (PRD §17 acceptance criteria, §22 definition of done):
 *
 *   1. ADMIN registers organization, project, memberships;
 *   2. ML_ENGINEER creates dataset;
 *   3. ML_ENGINEER creates UploadSession, completes upload -> RAW DatasetVersion;
 *   4. ML_ENGINEER starts ANALYZE_ONLY -> mocked Python events drive the
 *      canonical step plan (5/15/25/45/60/75/90/100) -> PROFILED + report
 *      and manifest artifacts;
 *   5. ML_ENGINEER creates ActionPlan preview against the DECISION_REPORT
 *      artifact (preview now dispatches PREVIEW_ACTION_PLAN to Python and we
 *      drive the bridge to register the ACTION_PLAN artifact);
 *   6. DATA_STEWARD creates an ApprovalRequest and APPROVES the data-quality
 *      plan;
 *   7. ML_ENGINEER executes the ActionPlan -> APPLY_SELECTED_ACTIONS
 *      dispatch -> mocked COMPLETED with PREPARED_DATASET -> CANDIDATE
 *      DatasetVersion is created with parentVersionId=source and
 *      sourceActionPlanId=plan; PREPARED_DATASET artifacts are reattached
 *      to the candidate version (TASK-022 review-fix);
 *   8. ADMIN walks the candidate through REVIEW_REQUIRED -> APPROVED ->
 *      TRAINING_READY (validation gates summary recorded);
 *   9. ML_ENGINEER creates an ExportPackage -> mocked EXPORT_DATASET
 *      COMPLETED with EXPORT_PACKAGE -> READY;
 *   10. ML_ENGINEER receives a signed download URL with audit;
 *   11. Validates that no raw PII sentinel injected through bridge messages
 *       ever lands in JobEvent or AuditEvent rows; no signed URL query
 *       strings or service signatures appear either;
 *   12. Re-runs architecture:check at the very end as a sanity assertion.
 */
import { execSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { join } from "node:path"

import type { INestApplication } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import { ANALYZE_ONLY_PROGRESS_PLAN } from "src/modules/jobs/job-progress.mapper"
import { PrismaService } from "src/prisma/prisma.service"

import { signBridgeRequest } from "./helpers/bridge"
import { resetDatabase } from "./helpers/database"
import { bootstrapTestApp, type FakeComputeClient } from "./helpers/test-app"

type SuperTestTarget = Parameters<typeof request>[0]

/**
 * Sentinel strings injected into outbound bridge messages so the post-flow
 * scan can prove they never reach persisted JobEvent/AuditEvent rows.
 *
 * The forms below are deliberately the kinds of content the
 * sanitizeJobEventMessage redactor recognises — emails, phones, and raw
 * keys (rawText/ssn/creditCard) — so the assertion validates the actual
 * redaction path rather than testing accidental absence. After redaction:
 *   - emails are replaced inline with [redacted-email];
 *   - phones are replaced inline with [redacted-phone];
 *   - any message containing the rawText/ssn/creditCard key is replaced
 *     wholesale with "Redacted job event message.".
 * Either way, the literal sentinel string must not appear in persisted rows.
 */
const PII_SENTINELS = {
  creditCard: "creditCard 4242 4242 4242 4242",
  email: "raw-email-victim@example.com",
  phone: "+7-999-123-45-67",
  rawText: "rawText: confidential plain text body",
  ssn: "ssn 123-45-6789"
} as const

/**
 * Canonical TASK-018 step plan, used to drive the bridge with the exact
 * stage names ANALYZE_ONLY_PROGRESS_PLAN expects so the backend's
 * step-based progress derivation produces 5/15/25/45/60/75/90/100.
 */

describe("Backend happy path (e2e)", () => {
  let app: INestApplication
  let prisma: PrismaService
  let jwtService: JwtService
  let computeFake: FakeComputeClient

  let adminToken: string
  let mlToken: string
  let stewardToken: string

  let adminUserId: string
  let mlUserId: string
  let riskUserId: string
  let stewardUserId: string

  let organizationId: string
  let projectId: string
  let datasetId: string

  const getServer = (): SuperTestTarget =>
    app.getHttpServer() as unknown as SuperTestTarget

  beforeAll(async () => {
    const bootstrapped = await bootstrapTestApp()
    app = bootstrapped.app
    computeFake = bootstrapped.computeFake
    prisma = app.get(PrismaService)
    jwtService = app.get(JwtService)

    await resetDatabase(prisma)

    // Seed users directly. Auth flow is exercised by other suites; e2e
    // focuses on the platform workflow end-to-end. Predictable user ids
    // make membership wiring trivial.
    const admin = await prisma.user.create({
      data: {
        email: "admin.e2e@dataforge.test",
        name: "E2E Admin",
        password: "argon2:placeholder",
        role: GlobalRole.ADMIN
      }
    })
    const ml = await prisma.user.create({
      data: {
        email: "ml.e2e@dataforge.test",
        name: "E2E ML",
        password: "argon2:placeholder",
        role: GlobalRole.ML_ENGINEER
      }
    })
    const risk = await prisma.user.create({
      data: {
        email: "risk.e2e@dataforge.test",
        name: "E2E Risk",
        password: "argon2:placeholder",
        role: GlobalRole.RISK_OFFICER
      }
    })
    const steward = await prisma.user.create({
      data: {
        email: "steward.e2e@dataforge.test",
        name: "E2E Steward",
        password: "argon2:placeholder",
        role: GlobalRole.DATA_STEWARD
      }
    })
    adminUserId = admin.id
    mlUserId = ml.id
    riskUserId = risk.id
    stewardUserId = steward.id
    adminToken = jwtService.sign({ id: adminUserId })
    mlToken = jwtService.sign({ id: mlUserId })
    stewardToken = jwtService.sign({ id: stewardUserId })
  }, 60_000)

  afterAll(async () => {
    if (app) await app.close()
  })

  it("registers organization, project, memberships and dataset", async () => {
    const orgRes = await request(getServer())
      .post("/api/v1/organizations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Acme Bank", slug: "acme-bank" })
      .expect(201)
    organizationId = orgRes.body.id as string
    expect(orgRes.body).toMatchObject({ slug: "acme-bank", name: "Acme Bank" })

    const projectRes = await request(getServer())
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        organizationId,
        slug: "fraud-detection",
        name: "Fraud Detection",
        riskProfile: "MVP_SAFE",
        policyVersion: "mvp_safe_v1"
      })
      .expect(201)
    projectId = projectRes.body.id as string

    // Project memberships are seeded directly; the membership API is outside
    // the happy-path scope.
    await prisma.membership.createMany({
      data: [
        {
          organizationId,
          projectId,
          userId: mlUserId,
          role: GlobalRole.ML_ENGINEER
        },
        {
          organizationId,
          projectId,
          userId: riskUserId,
          role: GlobalRole.RISK_OFFICER
        },
        {
          organizationId,
          projectId,
          userId: stewardUserId,
          role: GlobalRole.DATA_STEWARD
        }
      ]
    })

    const datasetRes = await request(getServer())
      .post(`/api/v1/projects/${projectId}/datasets`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({
        slug: "transactions",
        name: "Transactions",
        description: "MVP fraud dataset",
        domain: "fraud_detection",
        primaryTaskType: "classification",
        targetLabel: "is_fraud",
        modalities: ["tabular"]
      })
      .expect(201)
    datasetId = datasetRes.body.id as string
    expect(datasetRes.body.projectId).toBe(projectId)
  })

  let uploadSessionId: string
  let uploadObjectKey: string
  let uploadBucket: string
  let rawVersionId: string

  it("creates a signed upload session and completes it into a RAW DatasetVersion", async () => {
    const createRes = await request(getServer())
      .post(`/api/v1/datasets/${datasetId}/upload-sessions`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({
        filename: "transactions-raw.zip",
        expectedContentType: "application/zip",
        expectedSizeBytes: 4096
      })
      .expect(201)
    uploadSessionId = createRes.body.uploadSessionId as string
    uploadObjectKey = createRes.body.target.objectKey as string
    uploadBucket = createRes.body.target.bucket as string
    expect(createRes.body.uploadUrl).toMatch(
      /^https:\/\/signed\.test\.local\/putObject/
    )
    expect(uploadObjectKey).toContain(`orgs/${organizationId}`)
    expect(uploadObjectKey).toContain(`projects/${projectId}`)
    expect(uploadObjectKey).toContain(`datasets/${datasetId}`)

    const completeRes = await request(getServer())
      .post(`/api/v1/upload-sessions/${uploadSessionId}/complete`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({
        uploadedObjectKey: uploadObjectKey,
        clientSha256:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        sizeBytes: 4096,
        contentType: "application/zip"
      })
      .expect(200)
    expect(completeRes.body.state).toBe("RAW")
    rawVersionId = completeRes.body.datasetVersionId as string

    const versions = await prisma.datasetVersion.findMany({
      where: { datasetId }
    })
    expect(versions).toHaveLength(1)
    expect(versions[0].state).toBe("RAW")

    const artifacts = await prisma.artifact.findMany({
      where: { datasetVersionId: versions[0].id }
    })
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0].kind).toBe("RAW_ARCHIVE")
    expect(artifacts[0].bucket).toBe(uploadBucket)
    expect(artifacts[0].objectKey).toBe(uploadObjectKey)
  })

  let analyzeJobId: string

  it("starts ANALYZE_ONLY, ingests canonical step-based progress and PROFILED transition", async () => {
    const analyzeRes = await request(getServer())
      .post(`/api/v1/dataset-versions/${rawVersionId}/analyze`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({})
      .expect(202)
    analyzeJobId = analyzeRes.body.jobId as string
    // Backend may return either QUEUED (between save and dispatch) or
    // RUNNING (after the synchronous compute dispatch). Both are valid
    // entry points for the status bridge.
    expect(["QUEUED", "RUNNING"]).toContain(analyzeRes.body.status)

    const dispatch = computeFake.dispatches.find(
      d => d.path === "/internal/jobs/analyze"
    )
    expect(dispatch).toBeDefined()
    expect(dispatch.body).toMatchObject({
      mode: "ANALYZE_ONLY",
      organization_id: organizationId,
      project_id: projectId,
      dataset_id: datasetId,
      dataset_version_id: rawVersionId
    })
    // Outbound signature headers stamped by ComputeSignatureService.
    expect(
      dispatch.headers["X-DataForge-Signature"] ??
        dispatch.headers["x-dataforge-signature"]
    ).toBeDefined()
    expect(
      dispatch.headers["X-DataForge-Body-SHA256"] ??
        dispatch.headers["x-dataforge-body-sha256"]
    ).toBeDefined()

    // Canonical analyze step plan (PRD §3.3.1) keyed by stage.
    // ANALYZE_STARTED is already produced by AnalyzeService.dispatch as the
    // QUEUED -> RUNNING transition, so the bridge starts at ARCHIVE_VALIDATED.
    const stageObjectKey = (suffix: string): string =>
      `orgs/${organizationId}/projects/${projectId}/datasets/${datasetId}/versions/${rawVersionId}/${suffix}`

    const intermediateSteps = ANALYZE_ONLY_PROGRESS_PLAN.filter(
      step =>
        step.stage !== "ANALYZE_STARTED" && step.stage !== "ANALYZE_COMPLETED"
    )
    for (const step of intermediateSteps) {
      await postBridgeEvent(analyzeJobId, {
        stage: step.stage,
        status: "RUNNING",
        progress: step.endPercent,
        // Sentinel PII deliberately injected here — sanitizeJobEventMessage
        // must redact it before persistence.
        message: `Compute progressed through ${step.stage}; ${PII_SENTINELS.email} ${PII_SENTINELS.phone}`
      })
    }

    // Final terminal event with the report and manifest artifacts that
    // unlock the RAW -> PROFILED auto-promotion (TASK-09-20 review fix).
    await postBridgeEvent(analyzeJobId, {
      stage: "ANALYZE_COMPLETED",
      status: "COMPLETED",
      progress: 100,
      message: `Analyze finished; raw row sample ${PII_SENTINELS.rawText}; SSN ${PII_SENTINELS.ssn}`,
      artifacts: [
        {
          kind: "DECISION_REPORT",
          schemaVersion: "decision_report.v1",
          uri: `s3://${uploadBucket}/${stageObjectKey("reports/decision_report.json")}`,
          sha256: "a".repeat(64)
        },
        {
          kind: "REVIEW_QUEUE",
          schemaVersion: "review_queue.v1",
          uri: `s3://${uploadBucket}/${stageObjectKey("reports/review_queue.jsonl")}`,
          sha256: "b".repeat(64)
        },
        {
          kind: "VALIDATED_MANIFEST",
          schemaVersion: "validated_manifest.v1",
          uri: `s3://${uploadBucket}/${stageObjectKey("reports/validated_manifest.json")}`,
          sha256: "f".repeat(64)
        }
      ]
    })

    const job = await prisma.platformJob.findUnique({
      where: { id: analyzeJobId }
    })
    expect(job?.status).toBe("COMPLETED")
    expect(job?.progress).toBe(100)
    // Verify the persisted JobEvent rows produced step-based progress
    // matching the canonical plan. AnalyzeService writes the
    // QUEUED + ANALYZE_STARTED entries; the bridge contributes the rest.
    const events = await prisma.jobEvent.findMany({
      orderBy: { createdAt: "asc" },
      where: { platformJobId: analyzeJobId }
    })
    const stageOrder = events.map(e => e.stage)
    expect(stageOrder).toEqual(
      expect.arrayContaining([
        "ANALYZE_STARTED",
        "ARCHIVE_VALIDATED",
        "RAW_MANIFEST_CREATED",
        "TABULAR_PROFILE_COMPLETED",
        "EVIDENCE_BUNDLE_CREATED",
        "DECISION_REPORT_CREATED",
        "REVIEW_QUEUE_CREATED",
        "ANALYZE_COMPLETED"
      ])
    )

    // Step-based progress derived from ANALYZE_ONLY_PROGRESS_PLAN must
    // include the canonical 15/25/45/60/75/90/100 percentages we emit
    // through the bridge. (5 belongs to ANALYZE_STARTED which AnalyzeService
    // writes without an explicit progress value; PlatformJob.progress
    // captures it through the step-based mapper but JobEvent.progress only
    // mirrors the input value, so we exclude it from this assertion.)
    const expectedJobEventPercents = [15, 25, 45, 60, 75, 90, 100]
    const observedPercents = new Set(
      events
        .map(e => e.progress)
        .filter((value): value is number => typeof value === "number")
    )
    for (const expectedPercent of expectedJobEventPercents) {
      expect(observedPercents.has(expectedPercent)).toBe(true)
    }

    const refreshedVersion = await prisma.datasetVersion.findUnique({
      where: { id: rawVersionId }
    })
    expect(refreshedVersion?.state).toBe("PROFILED")

    const reportArtifacts = await prisma.artifact.findMany({
      where: { datasetVersionId: rawVersionId }
    })
    const kinds = reportArtifacts.map(a => a.kind)
    expect(kinds).toEqual(
      expect.arrayContaining([
        "RAW_ARCHIVE",
        "DECISION_REPORT",
        "REVIEW_QUEUE",
        "VALIDATED_MANIFEST"
      ])
    )

    // ActionPlanPolicyService reads recommendations from
    // decisionReport.metadata.summary. The bridge writes metadata=null because
    // backend does not blindly trust Python payloads. Tests inject the
    // recommendation catalog directly to unblock the preview flow without
    // weakening the bridge contract.
    const decisionReport = reportArtifacts.find(
      a => a.kind === "DECISION_REPORT"
    )
    expect(decisionReport).toBeDefined()
    await prisma.artifact.update({
      where: { id: decisionReport.id },
      data: {
        metadata: {
          summary: {
            recommendations: [
              {
                id: "rec_dup_1",
                kind: "DUPLICATE_REMOVAL",
                defaultMethodId: "drop",
                allowedMethodIds: ["drop", "mark"]
              },
              {
                id: "rec_imp_1",
                kind: "MISSING_VALUE_IMPUTATION",
                defaultMethodId: "group_median",
                allowedMethodIds: ["group_median", "constant"]
              }
            ]
          }
        }
      }
    })
  })

  let actionPlanId: string
  let actionPlanConfigHash: string
  let previewJobId: string

  it("creates an ActionPlan preview and drives the PREVIEW_ACTION_PLAN bridge", async () => {
    computeFake.reset()
    const previewRes = await request(getServer())
      .post(`/api/v1/dataset-versions/${rawVersionId}/action-plans/preview`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({
        selectedRecommendationIds: ["rec_dup_1", "rec_imp_1"],
        targetVersionName: "v2-candidate"
      })
    expect(previewRes.status).toBe(201)
    actionPlanId = previewRes.body.id as string
    actionPlanConfigHash = previewRes.body.configHash as string
    expect(actionPlanConfigHash).toMatch(/^[a-f0-9]+$/)
    expect(previewRes.body.sourceDatasetVersionId).toBe(rawVersionId)
    expect(previewRes.body.selectedRecommendationIds).toEqual(
      expect.arrayContaining(["rec_dup_1", "rec_imp_1"])
    )

    // Selecting only DUPLICATE_REMOVAL + MISSING_VALUE_IMPUTATION (data
    // quality kinds) must trigger DATA_STEWARD approval per
    // ActionPlanPolicyService.
    expect(previewRes.body.requiresApproval).toBe(true)
    expect(previewRes.body.requiredApproverRole).toBe("DATA_STEWARD")

    // Preview now dispatches PREVIEW_ACTION_PLAN to Python (review-fix #2).
    const dispatch = computeFake.dispatches.find(
      d => d.path === "/internal/jobs/action-plan-preview"
    )
    expect(dispatch).toBeDefined()
    expect(dispatch.body).toMatchObject({
      organization_id: organizationId,
      project_id: projectId,
      dataset_id: datasetId,
      dataset_version_id: rawVersionId,
      config_hash: actionPlanConfigHash
    })

    const preview = await prisma.platformJob.findFirst({
      where: { actionPlanId, jobType: "PREVIEW_ACTION_PLAN" }
    })
    expect(preview).toBeDefined()
    previewJobId = preview.id

    // Drive the preview job to completion through the bridge so JobEvent
    // rows exist for the preview lifecycle. Backend already persisted the
    // ActionPlanRecord at preview() time, so this completion does not
    // mutate the record - it only records job progress.
    await postBridgeEvent(previewJobId, {
      stage: "ACTION_PLAN_PREVIEW_COMPLETED",
      status: "COMPLETED",
      progress: 100,
      message: "Preview computation finished"
    })

    const previewJob = await prisma.platformJob.findUnique({
      where: { id: previewJobId }
    })
    expect(previewJob?.status).toBe("COMPLETED")
  })

  let approvalRequestId: string

  it("DATA_STEWARD creates an ApprovalRequest and APPROVES the data-quality plan", async () => {
    const requestRes = await request(getServer())
      .post(`/api/v1/action-plans/${actionPlanId}/approval-requests`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({
        reason: "Workflow gate triggered for ActionPlan apply"
      })
    expect([201, 409]).toContain(requestRes.status)

    const pending = await prisma.approvalRequest.findFirst({
      where: { actionPlanId, status: "PENDING" }
    })
    if (!pending) {
      throw new Error(
        "Expected a PENDING approval request after preview/approval-request POST"
      )
    }
    approvalRequestId = pending.id

    const decideRes = await request(getServer())
      .post(`/api/v1/approval-requests/${approvalRequestId}/decisions`)
      .set("Authorization", `Bearer ${stewardToken}`)
      .send({
        decision: "APPROVED",
        reason: "OK to apply"
      })
    expect([200, 201]).toContain(decideRes.status)
    expect(decideRes.body).toMatchObject({
      decision: { decision: "APPROVED" }
    })

    const refreshedRequest = await prisma.approvalRequest.findUnique({
      where: { id: approvalRequestId }
    })
    expect(refreshedRequest?.status).toBe("APPROVED")

    const refreshedPlan = await prisma.actionPlanRecord.findUnique({
      where: { id: actionPlanId }
    })
    expect(refreshedPlan?.status).toBe("APPROVED")
  })

  let candidateVersionId: string
  let applyJobId: string

  it("executes the approved ActionPlan into a CANDIDATE DatasetVersion with linked artifacts", async () => {
    computeFake.reset()
    const executeRes = await request(getServer())
      .post(`/api/v1/action-plans/${actionPlanId}/execute`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({})
    expect([200, 201, 202]).toContain(executeRes.status)
    applyJobId = executeRes.body.jobId as string

    const dispatch = computeFake.dispatches.find(
      d => d.path === "/internal/jobs/apply-selected-actions"
    )
    expect(dispatch).toBeDefined()
    expect(dispatch.body).toMatchObject({
      action_plan_artifact: { kind: "ACTION_PLAN" },
      config_hash: actionPlanConfigHash,
      organization_id: organizationId,
      project_id: projectId,
      dataset_id: datasetId
    })

    const preparedKey = `orgs/${organizationId}/projects/${projectId}/jobs/${applyJobId}/prepared_dataset.parquet`
    await postBridgeEvent(applyJobId, {
      stage: "APPLY_RUNNING",
      progress: 50,
      status: "RUNNING",
      message: `Materialising prepared rows (skipping ${PII_SENTINELS.rawText})`
    })
    await postBridgeEvent(applyJobId, {
      stage: "APPLY_COMPLETED",
      status: "COMPLETED",
      progress: 100,
      message: `Apply finished; sample contact ${PII_SENTINELS.email}`,
      artifacts: [
        {
          kind: "PREPARED_DATASET",
          schemaVersion: "prepared_dataset.v1",
          uri: `s3://${uploadBucket}/${preparedKey}`,
          sha256: "c".repeat(64)
        }
      ]
    })

    // CANDIDATE version now exists, parented to the source RAW version.
    const candidate = await prisma.datasetVersion.findFirst({
      where: { sourceActionPlanId: actionPlanId }
    })
    expect(candidate).toBeDefined()
    expect(candidate.parentVersionId).toBe(rawVersionId)
    expect(candidate.state).toBe("CANDIDATE")
    expect(candidate.createdByJobId).toBe(applyJobId)
    candidateVersionId = candidate.id

    // PREPARED_DATASET artifacts must now belong to the candidate version
    // (TASK-022 review-fix), not to the source.
    const candidateArtifacts = await prisma.artifact.findMany({
      where: { datasetVersionId: candidateVersionId, kind: "PREPARED_DATASET" }
    })
    expect(candidateArtifacts).toHaveLength(1)
    expect(candidateArtifacts[0].platformJobId).toBe(applyJobId)

    const sourceArtifacts = await prisma.artifact.findMany({
      where: { datasetVersionId: rawVersionId, kind: "PREPARED_DATASET" }
    })
    expect(sourceArtifacts).toHaveLength(0)

    // ActionPlanRecord transitions to MATERIALIZED with the candidate id.
    const refreshedPlan = await prisma.actionPlanRecord.findUnique({
      where: { id: actionPlanId }
    })
    expect(refreshedPlan?.status).toBe("MATERIALIZED")
    expect(refreshedPlan?.targetDatasetVersionId).toBe(candidateVersionId)
  })

  it("walks CANDIDATE -> REVIEW_REQUIRED -> APPROVED -> TRAINING_READY", async () => {
    // PRD §3.8 has CANDIDATE -> VALIDATING|REVIEW_REQUIRED but no public
    // endpoint advances CANDIDATE today (validation is gated by Python
    // outputs that the MVP does not enforce yet). For e2e we move
    // CANDIDATE -> REVIEW_REQUIRED through Prisma so the rest of the
    // promote API can be exercised through real HTTP calls.
    await prisma.datasetVersion.update({
      where: { id: candidateVersionId },
      data: { state: "REVIEW_REQUIRED" }
    })

    const promoteToApproved = await request(getServer())
      .post(`/api/v1/dataset-versions/${candidateVersionId}/promote`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({})
    expect([200, 201]).toContain(promoteToApproved.status)
    let refreshed = await prisma.datasetVersion.findUnique({
      where: { id: candidateVersionId }
    })
    expect(refreshed?.state).toBe("APPROVED")

    const promoteToReady = await request(getServer())
      .post(`/api/v1/dataset-versions/${candidateVersionId}/promote`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validationGatesPassed: true,
        validationGatesSummary: {
          gates: ["schema", "drift", "model_impact"]
        }
      })
    expect([200, 201]).toContain(promoteToReady.status)
    refreshed = await prisma.datasetVersion.findUnique({
      where: { id: candidateVersionId }
    })
    expect(refreshed?.state).toBe("TRAINING_READY")

    // Promotion audit metadata records from/to states (no raw artifact body).
    const audits = await prisma.auditEvent.findMany({
      where: {
        eventType: "DATASET_VERSION_PROMOTED",
        entityId: candidateVersionId
      },
      orderBy: { createdAt: "asc" }
    })
    expect(audits.length).toBeGreaterThanOrEqual(2)
  })

  let exportPackageId: string
  let exportArtifactId: string
  let exportJobId: string

  it("creates an ExportPackage, attaches EXPORT_PACKAGE artifact and serves a signed download URL", async () => {
    computeFake.reset()
    const createRes = await request(getServer())
      .post(`/api/v1/dataset-versions/${candidateVersionId}/export-packages`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({ exportFormat: "PARQUET" })
      .expect(202)
    exportPackageId = createRes.body.id as string

    const dispatch = computeFake.dispatches.find(
      d => d.path === "/internal/jobs/export-package"
    )
    expect(dispatch).toBeDefined()
    expect(dispatch.body).toMatchObject({
      platform_job_id: expect.any(String)
    })
    const exportBody = dispatch.body
    if (
      !exportBody ||
      !("platform_job_id" in exportBody) ||
      typeof exportBody.platform_job_id !== "string"
    ) {
      throw new Error("Export dispatch did not include platform_job_id")
    }
    exportJobId = exportBody.platform_job_id

    const exportObjectKey = `orgs/${organizationId}/projects/${projectId}/datasets/${datasetId}/versions/${candidateVersionId}/exports/package.parquet`
    await postBridgeEvent(exportJobId, {
      stage: "EXPORT_COMPLETED",
      status: "COMPLETED",
      progress: 100,
      message: `Export finished; preview row ${PII_SENTINELS.rawText}`,
      artifacts: [
        {
          kind: "EXPORT_PACKAGE",
          schemaVersion: "export_package.v1",
          uri: `s3://${uploadBucket}/${exportObjectKey}`,
          sha256: "e".repeat(64)
        }
      ]
    })

    const exportRow = await prisma.exportPackageRecord.findUnique({
      where: { id: exportPackageId }
    })
    expect(exportRow?.status).toBe("READY")
    expect(exportRow?.artifactIds.length).toBeGreaterThanOrEqual(1)
    exportArtifactId = exportRow.artifactIds[0]

    const signedRes = await request(getServer())
      .post(`/api/v1/export-packages/${exportPackageId}/signed-download-url`)
      .set("Authorization", `Bearer ${mlToken}`)
      .send({ artifactId: exportArtifactId })
    expect([200, 201]).toContain(signedRes.status)
    expect(signedRes.body.url).toMatch(
      /^https:\/\/signed\.test\.local\/getObject/
    )
    expect(signedRes.body.expiresInSeconds).toBeGreaterThanOrEqual(60)

    const audits = await prisma.auditEvent.findMany({
      where: {
        eventType: "EXPORT_PACKAGE_DOWNLOAD_REQUESTED",
        entityId: exportPackageId
      }
    })
    expect(audits.length).toBeGreaterThanOrEqual(1)
    const auditMeta = JSON.stringify(audits[0].metadata ?? {})
    // Audit metadata must not contain the signed URL or its query string.
    expect(auditMeta).not.toContain("token=")
    expect(auditMeta).not.toContain("signed.test.local")
    expect(auditMeta).not.toContain("Signature=")
  })

  it("never persists raw PII sentinels, signed URL bodies or service signatures", async () => {
    const events = await prisma.jobEvent.findMany()
    const audits = await prisma.auditEvent.findMany()
    const haystack = JSON.stringify({ events, audits })

    // Sentinels embed distinctive markers; if any survive, redaction is
    // broken. We assert per-sentinel so failures pinpoint the leak.
    for (const [name, sentinel] of Object.entries(PII_SENTINELS)) {
      expect({
        name,
        leak: haystack.includes(sentinel) ? sentinel : null
      }).toEqual({ name, leak: null })
    }

    // Signed URL query strings must never end up in JobEvent or AuditEvent.
    expect(haystack).not.toMatch(/https?:\/\/[^"\s]+\?[^"\s]+/)
    expect(haystack).not.toContain("X-DataForge-Signature")
    expect(haystack).not.toContain("x-dataforge-signature")
  })

  it("repository layout still respects src/modules/* (architecture:check)", () => {
    const output = execSync("node scripts/check-architecture.js", {
      cwd: process.cwd()
    }).toString()
    expect(output).toContain("Architecture check passed")

    const srcDirs = readdirSync(join(process.cwd(), "src"), {
      withFileTypes: true
    })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
    expect(srcDirs).toEqual([
      "common",
      "config",
      "contracts",
      "modules",
      "prisma"
    ])
  })

  // ------------ helpers ------------

  async function postBridgeEvent(
    jobId: string,
    body: Record<string, unknown>
  ): Promise<void> {
    const secret = process.env.INTERNAL_STATUS_BRIDGE_SIGNING_SECRET
    if (!secret) {
      throw new Error(
        "INTERNAL_STATUS_BRIDGE_SIGNING_SECRET is not set in the test process"
      )
    }
    const signed = signBridgeRequest({
      body,
      jobId,
      organizationId,
      projectId,
      secret
    })
    const httpRes = await request(getServer())
      .post(signed.url)
      .set(signed.headers)
      .send(signed.body)
    expect([200, 202]).toContain(httpRes.status)
  }
})
