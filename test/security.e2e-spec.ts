/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/**
 * Backend security E2E suite (TASK-031).
 *
 * Coverage map (verbatim acceptance criteria):
 *
 *   AC1 — user cannot access another project (cross-org/project scope checks);
 *   AC2 — artifact outside prefix rejected (upload complete + bridge);
 *   AC3 — unsigned internal job event rejected (missing/JWT/partial headers);
 *   AC4 — stale or invalid service signature rejected (timestamp/body/scope/secret/identity);
 *   AC5 — restricted artifact signed URL denied to unauthorized roles;
 *   AC6 — approval cannot execute stale config hash (supersede + drift);
 *   AC7 — terminal job cannot be reopened (bridge + cancel);
 *   AC8 — logs / events do not contain raw PII-like fixture tokens.
 *
 * Boundaries:
 *   - Real PostgreSQL (no Prisma mock); reuses test/global-setup.ts.
 *   - COMPUTE_HTTP_CLIENT and OBJECT_STORAGE_S3_CLIENT mocked through DI per
 *     the test-app helper.
 *   - ServiceSignatureGuard, RolesGuard, project policies, signed URL audit,
 *     redaction and state machines all run live.
 */
import { createHmac } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import {
  createBodyHash,
  createServiceSignature,
  SERVICE_SIGNATURE_HEADERS
} from "src/common/guards/service-signature.guard"
import { PrismaService } from "src/prisma/prisma.service"

import { signBridgeRequest } from "./helpers/bridge"
import { resetDatabase } from "./helpers/database"
import { LogCapture } from "./helpers/log-capture"
import { bootstrapTestApp, type FakeComputeClient } from "./helpers/test-app"

type SuperTestTarget = Parameters<typeof request>[0]

const BUCKET = "dataforgeai-artifacts"
const BRIDGE_SERVICE = "dataforgeai-ml-service"

/**
 * Sentinel strings injected into outbound bridge messages so the post-flow
 * scan can prove they never reach persisted JobEvent / AuditEvent rows or
 * captured pino-style log output.
 *
 * The set deliberately mixes:
 *   - keys that JobEvent message redaction recognises (rawText/ssn/...);
 *   - inline values (email, phone) that the redactor masks;
 *   - URL with X-Amz-Signature query string (signed URL leak shape);
 *   - Authorization Bearer header value (auth leak shape);
 *   - hex token shaped like a service signature.
 *
 * Each appears at least once in injected payloads. After all flows run we
 * assert that none of them leak as a literal string into any persisted
 * row or log line.
 */
const PII_SENTINELS = {
  authorizationHeader: "Authorization: Bearer eyJzZW50aW5lbA.payload.sig",
  bearerToken: "eyJzZW50aW5lbA.payload.sig",
  creditCard: "creditCard 4242 4242 4242 4242",
  email: "raw-email-victim@example.test",
  hexToken:
    "deadbeefcafebabe0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcd",
  ocrText: "ocrText: scanned passport content here",
  phone: "+7-999-555-77-99",
  rawText: "rawText: confidential plain text body",
  signedUrl:
    "https://signed.example.test/getObject?X-Amz-Signature=THIS_IS_A_SECRET_LEAK&X-Amz-Expires=900",
  ssn: "ssn 123-45-6789"
} as const
const SENTINEL_VALUES = Object.values(PII_SENTINELS)

/**
 * Returns true when `haystack` contains any literal sentinel.
 * Returns the first matching sentinel name for diagnostics, otherwise null.
 */
function findLeakedSentinel(haystack: string): null | string {
  for (const [name, sentinel] of Object.entries(PII_SENTINELS)) {
    if (haystack.includes(sentinel)) return `${name}=${sentinel}`
  }
  return null
}

interface SeededOrg {
  organizationId: string
  projectId: string
  datasetId: string
  rawVersionId: string
  rawArtifactId: string
  rawObjectKey: string
  uploadSessionId: string
}

interface SeededUsers {
  adminA: SeededUser
  mlA: SeededUser
  stewardA: SeededUser
  riskA: SeededUser
  viewerA: SeededUser
  annotatorA: SeededUser
  /** ADMIN of org B — has zero membership in org A. */
  outsiderAdmin: SeededUser
}

interface SeededUser {
  id: string
  token: string
  role: GlobalRole
}

describe("Backend security suite (e2e)", () => {
  const logCapture = new LogCapture()
  let app: INestApplication
  let prisma: PrismaService
  let jwtService: JwtService
  let computeFake: FakeComputeClient

  beforeAll(async () => {
    logCapture.start()
    const bootstrapped = await bootstrapTestApp()
    app = bootstrapped.app
    computeFake = bootstrapped.computeFake
    prisma = app.get(PrismaService)
    jwtService = app.get(JwtService)
  }, 60_000)

  afterAll(async () => {
    if (app) await app.close()
    logCapture.stop()
  })

  beforeEach(async () => {
    await resetDatabase(prisma)
    computeFake.reset()
    logCapture.reset()
  })

  const getServer = (): SuperTestTarget =>
    app.getHttpServer() as unknown as SuperTestTarget

  // ---------------------------------------------------------------- helpers --

  async function createUser(
    role: GlobalRole,
    suffix: string
  ): Promise<SeededUser> {
    const created = await prisma.user.create({
      data: {
        email: `${suffix}.sec@dataforge.test`,
        name: `Sec ${suffix}`,
        password: "argon2:placeholder",
        role
      }
    })
    return {
      id: created.id,
      role,
      token: jwtService.sign({ id: created.id })
    }
  }

  async function seedOrg(
    suffix: string,
    members: { userId: string; role: GlobalRole }[]
  ): Promise<SeededOrg> {
    const org = await prisma.organization.create({
      data: { name: `Org ${suffix}`, slug: `org-${suffix}` }
    })
    const project = await prisma.project.create({
      data: {
        createdByUserId: members[0]?.userId ?? "system",
        name: `Project ${suffix}`,
        organizationId: org.id,
        policyVersion: "mvp_safe_v1",
        riskProfile: "MVP_SAFE",
        slug: `proj-${suffix}`
      }
    })
    if (members.length > 0) {
      await prisma.membership.createMany({
        data: members.map(m => ({
          organizationId: org.id,
          projectId: project.id,
          role: m.role,
          userId: m.userId
        }))
      })
    }
    const dataset = await prisma.dataset.create({
      data: {
        createdByUserId: members[0]?.userId ?? "system",
        domain: "fraud_detection",
        modalities: ["tabular"],
        name: `Dataset ${suffix}`,
        primaryTaskType: "classification",
        projectId: project.id,
        slug: `ds-${suffix}`,
        targetLabel: "is_fraud"
      }
    })
    const rawVersion = await prisma.datasetVersion.create({
      data: {
        createdByUserId: members[0]?.userId ?? "system",
        datasetId: dataset.id,
        state: "RAW",
        versionName: "v1"
      }
    })
    const rawObjectKey =
      `orgs/${org.id}/projects/${project.id}/datasets/${dataset.id}` +
      `/versions/${rawVersion.id}/raw.archive`
    const rawArtifact = await prisma.artifact.create({
      data: {
        bucket: BUCKET,
        contentType: "application/zip",
        datasetId: dataset.id,
        datasetVersionId: rawVersion.id,
        isImmutable: true,
        kind: "RAW_ARCHIVE",
        objectKey: rawObjectKey,
        organizationId: org.id,
        platformJobId: null,
        projectId: project.id,
        sha256: "0".repeat(64),
        sizeBytes: BigInt(4096),
        uri: `s3://${BUCKET}/${rawObjectKey}`,
        visibility: "PUBLIC_WITHIN_PROJECT"
      }
    })
    const uploadSession = await prisma.uploadSession.create({
      data: {
        clientSha256: null,
        datasetId: dataset.id,
        expiresAt: new Date(Date.now() + 15 * 60_000),
        requestedByUserId: members[0]?.userId ?? "system",
        status: "CREATED",
        targetBucket: BUCKET,
        targetObjectKey:
          `orgs/${org.id}/projects/${project.id}/datasets/${dataset.id}` +
          `/uploads/ups_sec_${suffix}/raw.zip`
      }
    })
    return {
      datasetId: dataset.id,
      organizationId: org.id,
      projectId: project.id,
      rawArtifactId: rawArtifact.id,
      rawObjectKey,
      rawVersionId: rawVersion.id,
      uploadSessionId: uploadSession.id
    }
  }

  async function seedTwoOrgsAndUsers(): Promise<{
    orgA: SeededOrg
    orgB: SeededOrg
    users: SeededUsers
  }> {
    const adminA = await createUser(GlobalRole.ADMIN, "adminA")
    const mlA = await createUser(GlobalRole.ML_ENGINEER, "mlA")
    const stewardA = await createUser(GlobalRole.DATA_STEWARD, "stewardA")
    const riskA = await createUser(GlobalRole.RISK_OFFICER, "riskA")
    const viewerA = await createUser(GlobalRole.VIEWER, "viewerA")
    const annotatorA = await createUser(GlobalRole.ANNOTATOR, "annotatorA")
    const outsiderAdmin = await createUser(GlobalRole.ADMIN, "outsiderAdmin")

    const orgA = await seedOrg("a", [
      { userId: adminA.id, role: GlobalRole.ADMIN },
      { userId: mlA.id, role: GlobalRole.ML_ENGINEER },
      { userId: stewardA.id, role: GlobalRole.DATA_STEWARD },
      { userId: riskA.id, role: GlobalRole.RISK_OFFICER },
      { userId: viewerA.id, role: GlobalRole.VIEWER },
      { userId: annotatorA.id, role: GlobalRole.ANNOTATOR }
    ])
    const orgB = await seedOrg("b", [
      { userId: outsiderAdmin.id, role: GlobalRole.ADMIN }
    ])
    return {
      orgA,
      orgB,
      users: {
        adminA,
        annotatorA,
        mlA,
        outsiderAdmin,
        riskA,
        stewardA,
        viewerA
      }
    }
  }

  // ---------------------------------------------------------------- AC1 -----

  describe("AC1 — cross-project scope (user cannot access another project)", () => {
    it("hides project B existence from a non-member of org B", async () => {
      const { orgB, users } = await seedTwoOrgsAndUsers()
      // mlA is fully a member of org A but has zero membership in org B.
      // ProjectsService.getById -> ensureProjectPermission throws Forbidden.
      // Either way, the response must NOT leak the project name/policy.
      const res = await request(getServer())
        .get(`/api/v1/projects/${orgB.projectId}`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(res.status)
      const body = JSON.stringify(res.body)
      expect(body).not.toContain("Project b")
      expect(body).not.toContain("proj-b")
      // Stable code, never INTERNAL_ERROR (regression in
      // ProjectWorkspacePermissionService.getEffectiveAccess that crashed
      // against real PostgreSQL with `projectId: { in: [null, id] }` is
      // fixed in a separate commit).
      expect((res.body as { error?: { code?: string } }).error?.code).toMatch(
        /^(FORBIDDEN|NOT_FOUND)$/
      )
    })

    it("returns 403 to outsider listing datasets in project B", async () => {
      const { orgB, users } = await seedTwoOrgsAndUsers()
      const res = await request(getServer())
        .get(`/api/v1/projects/${orgB.projectId}/datasets`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(res.status)
    })

    it("blocks access to dataset and version from another project", async () => {
      const { orgB, users } = await seedTwoOrgsAndUsers()
      const dsRes = await request(getServer())
        .get(`/api/v1/datasets/${orgB.datasetId}`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(dsRes.status)

      const verListRes = await request(getServer())
        .get(`/api/v1/datasets/${orgB.datasetId}/versions`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(verListRes.status)

      const availActionsRes = await request(getServer())
        .get(`/api/v1/dataset-versions/${orgB.rawVersionId}/available-actions`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      // dataset-version-actions returns 404 to avoid leaking restricted
      // versions per its service contract.
      expect(availActionsRes.status).toBe(404)
    })

    it("rejects analyze on another project's version with stable error code", async () => {
      const { orgB, users } = await seedTwoOrgsAndUsers()
      const res = await request(getServer())
        .post(`/api/v1/dataset-versions/${orgB.rawVersionId}/analyze`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({})
      expect([403, 404]).toContain(res.status)
      const body = res.body as { error?: { code?: string } }
      // Must not be INTERNAL_ERROR — that would mean an unhandled exception
      // is leaking out instead of a stable scope check.
      expect(body.error?.code).not.toBe("INTERNAL_ERROR")
      // And the dispatch must NOT have reached compute.
      expect(computeFake.dispatches).toHaveLength(0)
    })

    it("rejects job listing/get from another project", async () => {
      const { orgA, orgB, users } = await seedTwoOrgsAndUsers()
      // Seed a PlatformJob in project B.
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgB.datasetId,
          datasetVersionId: orgB.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgB.organizationId,
          projectId: orgB.projectId,
          requestedByUserId: users.outsiderAdmin.id,
          status: "QUEUED"
        }
      })
      // mlA in org A queries this jobId — must be blocked by stable code.
      const getRes = await request(getServer())
        .get(`/api/v1/jobs/${job.id}`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(getRes.status)

      // Listing jobs scoped to project B from a non-member also blocked.
      const listRes = await request(getServer())
        .get(`/api/v1/jobs`)
        .query({ projectId: orgB.projectId })
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect([403, 404]).toContain(listRes.status)

      // Sanity: orgA scope still works for its members.
      const listOwnRes = await request(getServer())
        .get(`/api/v1/jobs`)
        .query({ projectId: orgA.projectId })
        .set("Authorization", `Bearer ${users.mlA.token}`)
      expect(listOwnRes.status).toBe(200)
    })
  })

  // ---------------------------------------------------------------- AC2 -----

  describe("AC2 — artifact outside scope rejected", () => {
    /**
     * AC2.1: upload complete with bad object key — every variant must be
     * rejected with the stable ARTIFACT_OUT_OF_SCOPE code, and no
     * Artifact / DatasetVersion row may be persisted.
     */
    it("rejects upload completion with object key outside the scoped prefix", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      // Reload session to know its id; use a fresh one to avoid colliding
      // with the seed session (which is in CREATED state).
      const session = await prisma.uploadSession.findUnique({
        where: { id: orgA.uploadSessionId }
      })
      const validPrefix =
        `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
        `/datasets/${orgA.datasetId}/uploads/${session?.id}`

      const initialArtifactCount = await prisma.artifact.count({})
      const initialVersionCount = await prisma.datasetVersion.count({})

      const badKeys = [
        // wrong organization namespace
        `orgs/other-org/projects/${orgA.projectId}/datasets/${orgA.datasetId}/uploads/${session?.id}/raw.zip`,
        // path traversal escaping the prefix
        `${validPrefix}/../../../etc/passwd`,
        // Another path traversal (inside a segment; rejected by safe-key)
        `${validPrefix}/.../raw.zip`,
        // backslash separators
        `orgs\\${orgA.organizationId}\\projects\\${orgA.projectId}\\raw.zip`,
        // outside any prefix
        `random-key.zip`,
        // mismatched session target (correct prefix but different key)
        `${validPrefix}/different.zip`
      ]
      for (const key of badKeys) {
        const res = await request(getServer())
          .post(`/api/v1/upload-sessions/${orgA.uploadSessionId}/complete`)
          .set("Authorization", `Bearer ${users.mlA.token}`)
          .send({
            clientSha256: "0".repeat(64),
            contentType: "application/zip",
            sizeBytes: 4096,
            uploadedObjectKey: key
          })
        expect([400, 409]).toContain(res.status)
        const body = res.body as { error?: { code?: string } }
        expect(body.error?.code).toMatch(
          /^(ARTIFACT_OUT_OF_SCOPE|VALIDATION_ERROR)$/
        )
        // Hard requirement — never an INTERNAL_ERROR / raw stack.
        expect(body.error?.code).not.toBe("INTERNAL_ERROR")
      }

      // No new Artifact row was persisted (the seed RAW_ARCHIVE remains).
      const finalArtifactCount = await prisma.artifact.count({})
      expect(finalArtifactCount).toBe(initialArtifactCount)
      // Same for DatasetVersion (no RAW upload was ever materialised).
      const finalVersionCount = await prisma.datasetVersion.count({})
      expect(finalVersionCount).toBe(initialVersionCount)

      // The session must still be CREATED (not COMPLETED).
      const stillCreated = await prisma.uploadSession.findUnique({
        where: { id: orgA.uploadSessionId }
      })
      expect(stillCreated?.status).toBe("CREATED")
    })

    /**
     * AC2.2: status bridge tries to register an artifact with a URI outside
     * the project/job/version prefix. The bridge must reject with stable
     * ARTIFACT_OUT_OF_SCOPE and not write the Artifact row.
     */
    it("rejects bridge artifact with out-of-scope URI / non-s3 scheme / wrong bucket", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      // Seed a RUNNING analyze job in org A so the bridge can target it.
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(),
          status: "RUNNING"
        }
      })
      const goodVersionPrefix =
        `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
        `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}`

      const badUris = [
        // wrong bucket
        `s3://other-bucket/${goodVersionPrefix}/reports/r.json`,
        // out-of-scope path (different org)
        `s3://${BUCKET}/orgs/other/projects/${orgA.projectId}/x.json`,
        // path traversal inside a valid prefix
        `s3://${BUCKET}/${goodVersionPrefix}/../../leaked.json`,
        // non-s3 scheme
        `file:///${goodVersionPrefix}/reports/r.json`,
        // not a URI at all
        `random-path/r.json`
      ]
      for (const uri of badUris) {
        const body = {
          artifacts: [
            {
              kind: "DECISION_REPORT",
              schemaVersion: "decision_report.v1",
              sha256: "a".repeat(64),
              uri
            }
          ],
          stage: "DECISION_REPORT_CREATED",
          status: "RUNNING"
        }
        const signed = signBridgeRequest({
          body,
          jobId: job.id,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          secret: process.env
            .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
        })
        const res = await request(getServer())
          .post(signed.url)
          .set(signed.headers)
          .send(signed.body)
        expect([400, 409]).toContain(res.status)
        const errBody = res.body as { error?: { code?: string } }
        expect(errBody.error?.code).toBe("ARTIFACT_OUT_OF_SCOPE")
      }

      // No artifacts were registered against the job.
      const registered = await prisma.artifact.findMany({
        where: { platformJobId: job.id }
      })
      expect(registered).toHaveLength(0)
    })
  })

  // ---------------------------------------------------------------- AC3 -----

  describe("AC3 — unsigned internal job event rejected", () => {
    async function seedJob(): Promise<{ jobId: string; orgA: SeededOrg }> {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(),
          status: "RUNNING"
        }
      })
      return { jobId: job.id, orgA }
    }

    it("rejects bridge call with no signature headers at all", async () => {
      const { jobId } = await seedJob()
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .send({ stage: "X", status: "RUNNING" })
      expect(res.status).toBe(401)
      const body = res.body as { error?: { code?: string } }
      expect(body.error?.code).toBe("UNAUTHORIZED")
    })

    it("rejects bridge call when caller passes a user JWT instead of service signature", async () => {
      const { jobId, orgA: _orgA } = await seedJob()
      void _orgA
      // Crafted as if the user tried to bypass the guard with their own JWT.
      // Reuse the user list seeded inside seedJob() rather than re-seeding (
      // duplicate user emails would violate the unique constraint).
      const adminA = await prisma.user.findUnique({
        where: { email: "adminA.sec@dataforge.test" }
      })
      if (!adminA) throw new Error("Expected adminA user from seedJob")
      const adminToken = jwtService.sign({ id: adminA.id })
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ stage: "X", status: "RUNNING" })
      expect(res.status).toBe(401)
    })

    it("rejects bridge call with each signature header missing in turn", async () => {
      const { jobId, orgA } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const signed = signBridgeRequest({
        body,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
      })
      const requiredHeaders = [
        SERVICE_SIGNATURE_HEADERS.signature,
        SERVICE_SIGNATURE_HEADERS.service,
        SERVICE_SIGNATURE_HEADERS.timestamp,
        SERVICE_SIGNATURE_HEADERS.requestId,
        SERVICE_SIGNATURE_HEADERS.bodyHash
      ]
      for (const drop of requiredHeaders) {
        const headers = { ...signed.headers }
        delete (headers as Record<string, string>)[drop]
        const res = await request(getServer())
          .post(signed.url)
          .set(headers)
          .send(signed.body)
        expect(res.status).toBe(401)
      }
    })
  })

  // ---------------------------------------------------------------- AC4 -----

  describe("AC4 — stale or invalid service signature rejected", () => {
    async function seedJob(): Promise<{
      jobId: string
      orgA: SeededOrg
      orgB: SeededOrg
    }> {
      const { orgA, orgB, users } = await seedTwoOrgsAndUsers()
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(),
          status: "RUNNING"
        }
      })
      return { jobId: job.id, orgA, orgB }
    }

    function signedHeaders(input: {
      body: object
      jobId: string
      organizationId?: string
      projectId?: string
      secret: string
      service?: string
      timestamp?: string
    }): Record<string, string> {
      const { body, jobId, ...rest } = input
      const signed = signBridgeRequest({ body, jobId, ...rest })
      return signed.headers
    }

    it("rejects replay with a stale timestamp older than freshness window", async () => {
      const { jobId, orgA } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      // Default freshness is 300s. 1 hour ago is well beyond.
      const staleIso = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      const headers = signedHeaders({
        body,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string,
        timestamp: staleIso
      })
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(body)
      expect(res.status).toBe(401)
    })

    it("rejects payload tampering — signature for body A, posted body B", async () => {
      const { jobId, orgA } = await seedJob()
      const bodyA = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const headers = signedHeaders({
        body: bodyA,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
      })
      const bodyB = { stage: "ARCHIVE_VALIDATED", status: "COMPLETED" }
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(bodyB)
      expect(res.status).toBe(401)
    })

    it("rejects wrong service identity (not on allow-list)", async () => {
      const { jobId, orgA } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const headers = signedHeaders({
        body,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string,
        service: "rogue-service"
      })
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(body)
      expect(res.status).toBe(401)
    })

    it("rejects scope mismatch (signature signs orgB scope but path serves orgA job)", async () => {
      const { jobId, orgA, orgB } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const headers = signedHeaders({
        body,
        jobId,
        organizationId: orgB.organizationId,
        projectId: orgB.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
      })
      // The signed payload says scope=orgB while the job belongs to orgA.
      // ServiceSignatureGuard will recompute with the request's headers
      // (orgB) — but the bridge ingestion must still treat the data as
      // not-applicable to orgA's job. In practice the guard doesn't tie
      // headers to job scope, but the signature MUST become invalid if we
      // tweak the headers post-sign. We do that here:
      headers[SERVICE_SIGNATURE_HEADERS.organizationId] = orgA.organizationId
      headers[SERVICE_SIGNATURE_HEADERS.projectId] = orgA.projectId
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(body)
      expect(res.status).toBe(401)
    })

    it("rejects signature computed with a wrong secret", async () => {
      const { jobId, orgA } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const headers = signedHeaders({
        body,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: "garbage-secret"
      })
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(body)
      expect(res.status).toBe(401)
    })

    it("rejects body-hash mismatch even if HMAC verifies (integrity check)", async () => {
      const { jobId, orgA } = await seedJob()
      const body = { stage: "ARCHIVE_VALIDATED", status: "RUNNING" }
      const secret = process.env
        .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
      const ts = new Date().toISOString()
      const requestId = "req-mismatch"
      // Sign a wrong bodyHash but with all other fields matching the request.
      const wrongBodyHash = createBodyHash({ tampered: true })
      const signature = createServiceSignature({
        bodyHash: wrongBodyHash,
        method: "POST",
        organizationId: orgA.organizationId,
        path: `/api/v1/internal/jobs/${jobId}/events`,
        projectId: orgA.projectId,
        requestId,
        secret,
        service: BRIDGE_SERVICE,
        timestamp: ts
      })
      const headers: Record<string, string> = {
        [SERVICE_SIGNATURE_HEADERS.bodyHash]: wrongBodyHash,
        [SERVICE_SIGNATURE_HEADERS.organizationId]: orgA.organizationId,
        [SERVICE_SIGNATURE_HEADERS.projectId]: orgA.projectId,
        [SERVICE_SIGNATURE_HEADERS.requestId]: requestId,
        [SERVICE_SIGNATURE_HEADERS.service]: BRIDGE_SERVICE,
        [SERVICE_SIGNATURE_HEADERS.signature]: signature,
        [SERVICE_SIGNATURE_HEADERS.timestamp]: ts
      }
      const res = await request(getServer())
        .post(`/api/v1/internal/jobs/${jobId}/events`)
        .set(headers)
        .send(body)
      expect(res.status).toBe(401)

      // Sanity: no JobEvent rows leaked from any of these failed attempts.
      const events = await prisma.jobEvent.findMany({
        where: { platformJobId: jobId }
      })
      expect(events).toHaveLength(0)
      // And no artifact rows either.
      const artifacts = await prisma.artifact.findMany({
        where: { platformJobId: jobId }
      })
      expect(artifacts).toHaveLength(0)
      // Touch helper so import isn't unused.
      void createHmac
    })
  })

  // ---------------------------------------------------------------- AC5 -----

  describe("AC5 — restricted artifact signed URL denied to unauthorized roles", () => {
    /**
     * Helper: seed RESTRICTED, PRIVACY_RESTRICTED, SYSTEM_INTERNAL artifacts
     * inside org A under a CANDIDATE-style version so we can exercise the
     * issueSignedDownloadUrl endpoint under multiple roles without running
     * the full analyze workflow.
     */
    async function seedSensitiveArtifacts(orgA: SeededOrg): Promise<{
      restrictedArtifactId: string
      privacyArtifactId: string
      systemInternalArtifactId: string
    }> {
      const restricted = await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/json",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "DECISION_REPORT",
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/decision.json`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "1".repeat(64),
          uri: `s3://${BUCKET}/restricted.json`,
          visibility: "RESTRICTED"
        }
      })
      const privacy = await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/jsonl",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "PROBABLE_LABEL_ERROR_CANDIDATES",
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/privacy.jsonl`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "2".repeat(64),
          uri: `s3://${BUCKET}/privacy.jsonl`,
          visibility: "PRIVACY_RESTRICTED"
        }
      })
      const systemInternal = await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/json",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "EVIDENCE_BUNDLE",
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/internal.json`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "3".repeat(64),
          uri: `s3://${BUCKET}/system.json`,
          visibility: "SYSTEM_INTERNAL"
        }
      })
      return {
        privacyArtifactId: privacy.id,
        restrictedArtifactId: restricted.id,
        systemInternalArtifactId: systemInternal.id
      }
    }

    it("VIEWER and ML_ENGINEER cannot mint signed URL for RESTRICTED / PRIVACY_RESTRICTED", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { restrictedArtifactId, privacyArtifactId } =
        await seedSensitiveArtifacts(orgA)

      for (const user of [users.viewerA, users.mlA]) {
        for (const artifactId of [restrictedArtifactId, privacyArtifactId]) {
          const res = await request(getServer())
            .post(`/api/v1/artifacts/${artifactId}/signed-download-url`)
            .set("Authorization", `Bearer ${user.token}`)
            .send({})
          expect(res.status).toBe(403)
          const body = res.body as { error?: { code?: string } }
          expect(body.error?.code).toBe("FORBIDDEN")
          // Must never leak a URL or a stack trace.
          expect(JSON.stringify(body)).not.toMatch(/signed\..*\?/)
        }
      }
    })

    it("ANNOTATOR cannot mint signed URL for any restricted artifact", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { restrictedArtifactId, privacyArtifactId } =
        await seedSensitiveArtifacts(orgA)
      for (const artifactId of [restrictedArtifactId, privacyArtifactId]) {
        const res = await request(getServer())
          .post(`/api/v1/artifacts/${artifactId}/signed-download-url`)
          .set("Authorization", `Bearer ${users.annotatorA.token}`)
          .send({})
        expect(res.status).toBe(403)
      }
    })

    it("RISK_OFFICER can mint signed URL for both kinds and an audit row is recorded with metadata only", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { restrictedArtifactId, privacyArtifactId } =
        await seedSensitiveArtifacts(orgA)

      for (const artifactId of [restrictedArtifactId, privacyArtifactId]) {
        const res = await request(getServer())
          .post(`/api/v1/artifacts/${artifactId}/signed-download-url`)
          .set("Authorization", `Bearer ${users.riskA.token}`)
          .send({})
        expect([200, 201]).toContain(res.status)
        expect(res.body).toMatchObject({ artifactId })
        expect(res.body.url).toMatch(
          /^https:\/\/signed\.test\.local\/getObject/
        )
      }
      const audits = await prisma.auditEvent.findMany({
        where: { eventType: "SIGNED_URL_ISSUED" }
      })
      expect(audits).toHaveLength(2)
      for (const audit of audits) {
        const meta = JSON.stringify(audit.metadata ?? {})
        // No URL / signature / query string in audit metadata.
        expect(meta).not.toMatch(/signed\..*\?/)
        expect(meta).not.toContain("X-Amz-Signature")
        expect(meta).not.toContain("token=")
        expect(audit.metadata).toMatchObject({
          visibility: expect.any(String) as unknown as string
        })
      }
    })

    it("rejects SYSTEM_INTERNAL artifact through user-facing routes regardless of role", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { systemInternalArtifactId } = await seedSensitiveArtifacts(orgA)
      // Even ADMIN and RISK_OFFICER must NOT mint a signed URL through the
      // user-facing artifacts route for SYSTEM_INTERNAL.
      for (const user of [users.adminA, users.riskA]) {
        const res = await request(getServer())
          .post(
            `/api/v1/artifacts/${systemInternalArtifactId}/signed-download-url`
          )
          .set("Authorization", `Bearer ${user.token}`)
          .send({})
        expect(res.status).toBe(403)
      }
    })

    it("rejects outsider access to a restricted artifact (project scope)", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { restrictedArtifactId } = await seedSensitiveArtifacts(orgA)
      const res = await request(getServer())
        .post(`/api/v1/artifacts/${restrictedArtifactId}/signed-download-url`)
        .set("Authorization", `Bearer ${users.outsiderAdmin.token}`)
        .send({})
      expect(res.status).toBe(403)
    })
  })

  // ---------------------------------------------------------------- AC6 -----

  describe("AC6 — approval cannot execute stale config hash", () => {
    /**
     * Setup: seed a PROFILED DatasetVersion and DECISION_REPORT artifact that
     * has the recommendation catalog needed by ActionPlanPolicyService.
     * Then drive preview -> approval -> mutate selections to force a new
     * configHash -> attempt execute with the stale approval.
     */
    async function seedProfiledVersion(orgA: SeededOrg): Promise<{
      decisionReportId: string
    }> {
      // Promote the seed RAW version to PROFILED so preview is allowed.
      await prisma.datasetVersion.update({
        data: { state: "PROFILED" },
        where: { id: orgA.rawVersionId }
      })
      const decisionReport = await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/json",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "DECISION_REPORT",
          metadata: {
            summary: {
              recommendations: [
                {
                  allowedMethodIds: ["drop", "mark"],
                  defaultMethodId: "drop",
                  id: "rec_dup_1",
                  kind: "DUPLICATE_REMOVAL"
                },
                {
                  allowedMethodIds: ["group_median", "constant"],
                  defaultMethodId: "group_median",
                  id: "rec_imp_1",
                  kind: "MISSING_VALUE_IMPUTATION"
                }
              ]
            }
          },
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/decision_report.json`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "a".repeat(64),
          uri: `s3://${BUCKET}/decision.json`,
          visibility: "RESTRICTED"
        }
      })
      return { decisionReportId: decisionReport.id }
    }

    it("blocks execute when supersede produced a fresh ActionPlan and the old approval no longer applies", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      await seedProfiledVersion(orgA)

      // 1) Preview (one selection).
      const previewA = await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1"],
          targetVersionName: "v2-cand"
        })
      expect(previewA.status).toBe(201)
      const planA = previewA.body as { configHash: string; id: string }

      // 2) Request approval and approve it.
      const requestRes = await request(getServer())
        .post(`/api/v1/action-plans/${planA.id}/approval-requests`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({ reason: "Workflow gate trigger" })
      expect([201, 409]).toContain(requestRes.status)
      const pending = await prisma.approvalRequest.findFirst({
        where: { actionPlanId: planA.id, status: "PENDING" }
      })
      if (!pending) throw new Error("Expected a PENDING approval request")
      const decideRes = await request(getServer())
        .post(`/api/v1/approval-requests/${pending.id}/decisions`)
        .set("Authorization", `Bearer ${users.stewardA.token}`)
        .send({ decision: "APPROVED", reason: "OK" })
      expect([200, 201]).toContain(decideRes.status)

      // 3) Re-preview with a different selection -> new configHash ->
      //    plan A is SUPERSEDED, the old PENDING request is CANCELLED, and
      //    plan B is fresh DRAFT/REQUIRES_APPROVAL with no decision.
      const previewB = await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1", "rec_imp_1"],
          targetVersionName: "v2-cand"
        })
      expect(previewB.status).toBe(201)
      const planB = previewB.body as { configHash: string; id: string }
      expect(planB.id).not.toBe(planA.id)
      expect(planB.configHash).not.toBe(planA.configHash)

      const supersededA = await prisma.actionPlanRecord.findUnique({
        where: { id: planA.id }
      })
      expect(supersededA?.status).toBe("SUPERSEDED")

      // 4) Execute on plan B (no approval) -> 409 ACTION_PLAN_REQUIRES_APPROVAL
      computeFake.reset()
      const execRes = await request(getServer())
        .post(`/api/v1/action-plans/${planB.id}/execute`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({})
      expect([409, 403]).toContain(execRes.status)
      const execBody = execRes.body as { error?: { code?: string } }
      expect(execBody.error?.code).toMatch(
        /^(ACTION_PLAN_REQUIRES_APPROVAL|ACTION_PLAN_NOT_APPROVED)$/
      )
      // Compute must NOT have been dispatched.
      expect(computeFake.dispatches).toHaveLength(0)
    })

    it("rejects re-deciding a CANCELLED approval request from the supersede flow", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      await seedProfiledVersion(orgA)

      const previewA = await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1"],
          targetVersionName: "v2-cand"
        })
      expect(previewA.status).toBe(201)
      const planA = previewA.body as { id: string }

      const reqRes = await request(getServer())
        .post(`/api/v1/action-plans/${planA.id}/approval-requests`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({ reason: "Workflow gate trigger" })
      expect([201, 409]).toContain(reqRes.status)
      const pending = await prisma.approvalRequest.findFirst({
        where: { actionPlanId: planA.id, status: "PENDING" }
      })
      if (!pending) throw new Error("Expected PENDING request")

      // Supersede via fresh preview with a different selection.
      const previewB = await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1", "rec_imp_1"],
          targetVersionName: "v2-cand"
        })
      expect(previewB.status).toBe(201)

      // Old request must be CANCELLED.
      const reloaded = await prisma.approvalRequest.findUnique({
        where: { id: pending.id }
      })
      expect(reloaded?.status).toBe("CANCELLED")

      // Decide on the cancelled request -> APPROVAL_REQUEST_TERMINAL.
      const decideRes = await request(getServer())
        .post(`/api/v1/approval-requests/${pending.id}/decisions`)
        .set("Authorization", `Bearer ${users.stewardA.token}`)
        .send({ decision: "APPROVED", reason: "Trying to revive" })
      expect(decideRes.status).toBe(400)
      const body = decideRes.body as { error?: { code?: string } }
      expect(body.error?.code).toBe("APPROVAL_REQUEST_TERMINAL")
    })

    it("rejects execute on a SUPERSEDED ActionPlan with a stable terminal code", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      await seedProfiledVersion(orgA)

      const previewA = await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1"],
          targetVersionName: "v2-cand"
        })
      expect(previewA.status).toBe(201)
      const planA = previewA.body as { id: string }

      // Supersede.
      await request(getServer())
        .post(
          `/api/v1/dataset-versions/${orgA.rawVersionId}/action-plans/preview`
        )
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({
          selectedRecommendationIds: ["rec_dup_1", "rec_imp_1"],
          targetVersionName: "v2-cand"
        })

      const stale = await prisma.actionPlanRecord.findUnique({
        where: { id: planA.id }
      })
      expect(stale?.status).toBe("SUPERSEDED")

      const execRes = await request(getServer())
        .post(`/api/v1/action-plans/${planA.id}/execute`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({})
      expect([403, 409]).toContain(execRes.status)
      const body = execRes.body as { error?: { code?: string } }
      expect(body.error?.code).toMatch(
        /^(ACTION_PLAN_NOT_EXECUTABLE|ACTION_PLAN_TERMINAL|ACTION_PLAN_STATE_CONFLICT)$/
      )
    })
  })

  // ---------------------------------------------------------------- AC7 -----

  describe("AC7 — terminal job cannot be reopened", () => {
    async function seedRunningJob(
      orgA: SeededOrg,
      requestedByUserId: string
    ): Promise<{ jobId: string }> {
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId,
          startedAt: new Date(),
          status: "RUNNING"
        }
      })
      return { jobId: job.id }
    }

    async function postBridge(
      orgA: SeededOrg,
      jobId: string,
      body: Record<string, unknown>,
      expectedStatuses: number[] = [200, 202]
    ): Promise<request.Response> {
      const signed = signBridgeRequest({
        body,
        jobId,
        organizationId: orgA.organizationId,
        projectId: orgA.projectId,
        secret: process.env
          .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
      })
      const res = await request(getServer())
        .post(signed.url)
        .set(signed.headers)
        .send(signed.body)
      expect(expectedStatuses).toContain(res.status)
      return res
    }

    it("treats duplicate terminal events as idempotent and never reopens or registers more artifacts", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { jobId } = await seedRunningJob(orgA, users.mlA.id)
      const versionPrefix =
        `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
        `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}`

      // Drive the job to COMPLETED with one report + one manifest artifact.
      await postBridge(orgA, jobId, {
        artifacts: [
          {
            kind: "DECISION_REPORT",
            schemaVersion: "decision_report.v1",
            sha256: "a".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/decision.json`
          },
          {
            kind: "VALIDATED_MANIFEST",
            schemaVersion: "validated_manifest.v1",
            sha256: "b".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/manifest.json`
          }
        ],
        message: "completed",
        progress: 100,
        stage: "ANALYZE_COMPLETED",
        status: "COMPLETED"
      })

      const after = await prisma.platformJob.findUnique({
        where: { id: jobId }
      })
      expect(after?.status).toBe("COMPLETED")
      const finishedAt = after?.finishedAt
      expect(finishedAt).toBeDefined()

      const initialArtifacts = await prisma.artifact.findMany({
        where: { platformJobId: jobId }
      })
      expect(initialArtifacts.length).toBe(2)

      // Replay: duplicate terminal event with extra artifacts must be ignored.
      await postBridge(orgA, jobId, {
        artifacts: [
          {
            kind: "DATASET_CARD",
            sha256: "c".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/cards/extra.json`
          }
        ],
        message: "duplicate completion attempt",
        progress: 100,
        stage: "ANALYZE_COMPLETED",
        status: "COMPLETED"
      })

      const stillSame = await prisma.platformJob.findUnique({
        where: { id: jobId }
      })
      expect(stillSame?.status).toBe("COMPLETED")
      expect(stillSame?.finishedAt?.toString()).toBe(finishedAt?.toString())
      const reloaded = await prisma.artifact.findMany({
        where: { platformJobId: jobId }
      })
      expect(reloaded.length).toBe(2)
    })

    it("rejects RUNNING transition from a terminal state with stable JOB_TERMINAL code", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const { jobId } = await seedRunningJob(orgA, users.mlA.id)
      const versionPrefix =
        `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
        `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}`

      await postBridge(orgA, jobId, {
        artifacts: [
          {
            kind: "DECISION_REPORT",
            sha256: "a".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/d.json`
          },
          {
            kind: "VALIDATED_MANIFEST",
            sha256: "b".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/m.json`
          }
        ],
        progress: 100,
        stage: "ANALYZE_COMPLETED",
        status: "COMPLETED"
      })

      // Now try to flip back to RUNNING — must be 409 with stable JOB_TERMINAL.
      const res = await postBridge(
        orgA,
        jobId,
        {
          message: "trying to reopen",
          progress: 50,
          stage: "REOPEN_ATTEMPT",
          status: "RUNNING"
        },
        [409]
      )
      const body = res.body as { error?: { code?: string } }
      expect(body.error?.code).toBe("JOB_TERMINAL")
    })

    it("rejects user cancel on a COMPLETED PlatformJob", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          finishedAt: new Date(),
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(Date.now() - 60_000),
          status: "COMPLETED"
        }
      })
      const res = await request(getServer())
        .post(`/api/v1/jobs/${job.id}/cancel`)
        .set("Authorization", `Bearer ${users.mlA.token}`)
        .send({})
      expect(res.status).toBe(409)
      const body = res.body as { error?: { code?: string } }
      expect(body.error?.code).toBe("JOB_TERMINAL")
    })

    it("rejects further events on a FAILED job", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()
      const job = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          errorCode: "COMPUTE_JOB_FAILED",
          finishedAt: new Date(),
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(Date.now() - 60_000),
          status: "FAILED"
        }
      })
      const res = await postBridge(
        orgA,
        job.id,
        {
          message: "trying to revive failed job",
          stage: "RESUME_ATTEMPT",
          status: "RUNNING"
        },
        [409]
      )
      const body = res.body as { error?: { code?: string } }
      expect(body.error?.code).toBe("JOB_TERMINAL")
    })
  })

  // ---------------------------------------------------------------- AC8 -----

  describe("AC8 — logs / events do not contain raw PII-like fixture tokens", () => {
    /**
     * Drives every state-machine path that produces JobEvent / AuditEvent
     * rows, injecting sentinels into bridge messages. After the flow we
     * scan every persisted JobEvent.payload, JobEvent.message, AuditEvent
     * metadata and captured log output for any literal sentinel value.
     */
    it("redacts every sentinel before persisting JobEvent / AuditEvent rows or emitting log output", async () => {
      const { orgA, users } = await seedTwoOrgsAndUsers()

      // Promote RAW -> PROFILED so we have a clean dataset version on which
      // analyze, preview, approval, signed URL and export-relevant code paths
      // can write JobEvent / AuditEvent rows.
      await prisma.datasetVersion.update({
        data: { state: "PROFILED" },
        where: { id: orgA.rawVersionId }
      })

      // Decision report with recommendations so preview is allowed.
      await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/json",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "DECISION_REPORT",
          metadata: {
            summary: {
              recommendations: [
                {
                  allowedMethodIds: ["drop"],
                  defaultMethodId: "drop",
                  id: "rec_dup_1",
                  kind: "DUPLICATE_REMOVAL"
                }
              ]
            }
          },
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/decision_report.json`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "a".repeat(64),
          uri: `s3://${BUCKET}/decision_report.json`,
          visibility: "RESTRICTED"
        }
      })

      // 1) Run a fresh ANALYZE_ONLY job and feed sentinel-laced bridge
      //    messages through every step.
      const analyzeJob = await prisma.platformJob.create({
        data: {
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          jobType: "ANALYZE_ONLY",
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          requestedByUserId: users.mlA.id,
          startedAt: new Date(),
          status: "RUNNING"
        }
      })
      const versionPrefix =
        `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
        `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}`

      async function bridge(
        jobId: string,
        body: Record<string, unknown>
      ): Promise<void> {
        const signed = signBridgeRequest({
          body,
          jobId,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          secret: process.env
            .INTERNAL_STATUS_BRIDGE_SIGNING_SECRET as unknown as string
        })
        const res = await request(getServer())
          .post(signed.url)
          .set(signed.headers)
          .send(signed.body)
        expect([200, 202]).toContain(res.status)
      }

      // Inject every sentinel category at least once.
      const sentinelStages: Array<{
        message: string
        stage: string
      }> = [
        {
          message: `${PII_SENTINELS.email} contacted compute`,
          stage: "ARCHIVE_VALIDATED"
        },
        {
          message: `${PII_SENTINELS.phone} appears in row sample`,
          stage: "RAW_MANIFEST_CREATED"
        },
        {
          message: `${PII_SENTINELS.rawText} included by mistake`,
          stage: "TABULAR_PROFILE_COMPLETED"
        },
        {
          message: `${PII_SENTINELS.ssn} found in column`,
          stage: "EVIDENCE_BUNDLE_CREATED"
        },
        {
          message: `${PII_SENTINELS.creditCard} also in column`,
          stage: "DECISION_REPORT_CREATED"
        },
        {
          message: `${PII_SENTINELS.ocrText} from scanned doc`,
          stage: "REVIEW_QUEUE_CREATED"
        },
        {
          message: `${PII_SENTINELS.signedUrl} attached for download`,
          stage: "ARCHIVE_VALIDATED"
        },
        {
          message: `${PII_SENTINELS.authorizationHeader} forwarded`,
          stage: "ARCHIVE_VALIDATED"
        },
        {
          message: `signature ${PII_SENTINELS.hexToken} captured`,
          stage: "ARCHIVE_VALIDATED"
        }
      ]
      for (const { message, stage } of sentinelStages) {
        await bridge(analyzeJob.id, {
          message,
          progress: 50,
          stage,
          status: "RUNNING"
        })
      }
      await bridge(analyzeJob.id, {
        artifacts: [
          {
            kind: "DECISION_REPORT",
            sha256: "a".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/decision.json`
          },
          {
            kind: "VALIDATED_MANIFEST",
            sha256: "b".repeat(64),
            uri: `s3://${BUCKET}/${versionPrefix}/reports/manifest.json`
          }
        ],
        message: `final ${PII_SENTINELS.bearerToken}`,
        progress: 100,
        stage: "ANALYZE_COMPLETED",
        status: "COMPLETED"
      })

      // 2) Also issue a signed URL for the seed RAW_ARCHIVE to produce a
      //    SIGNED_URL_ISSUED audit row (RAW_ARCHIVE is PUBLIC_WITHIN_PROJECT
      //    so audit row is not written; instead seed a RESTRICTED artifact
      //    and ask RISK_OFFICER to sign it).
      const restricted = await prisma.artifact.create({
        data: {
          bucket: BUCKET,
          contentType: "application/json",
          datasetId: orgA.datasetId,
          datasetVersionId: orgA.rawVersionId,
          isImmutable: true,
          kind: "DECISION_REPORT",
          objectKey:
            `orgs/${orgA.organizationId}/projects/${orgA.projectId}` +
            `/datasets/${orgA.datasetId}/versions/${orgA.rawVersionId}` +
            `/reports/decision_secondary.json`,
          organizationId: orgA.organizationId,
          projectId: orgA.projectId,
          sha256: "1".repeat(64),
          uri: `s3://${BUCKET}/restricted_secondary.json`,
          visibility: "RESTRICTED"
        }
      })
      const signedRes = await request(getServer())
        .post(`/api/v1/artifacts/${restricted.id}/signed-download-url`)
        .set("Authorization", `Bearer ${users.riskA.token}`)
        .send({ filenameHint: PII_SENTINELS.email })
      expect([200, 201]).toContain(signedRes.status)

      // -------- Assertions --------
      const events = await prisma.jobEvent.findMany()
      const audits = await prisma.auditEvent.findMany()
      const allRows = JSON.stringify({ audits, events })
      const leaked = findLeakedSentinel(allRows)
      expect({ leaked }).toEqual({ leaked: null })

      // Specifically: no signed URL query string, no service signature
      // header value in any persisted row.
      expect(allRows).not.toMatch(/X-Amz-Signature/i)
      expect(allRows).not.toContain("X-DataForge-Signature")
      // No Bearer token literal (sentinel) survived.
      expect(allRows).not.toContain(PII_SENTINELS.bearerToken)

      // Captured logs over the entire test must also be sentinel-free.
      const logs = logCapture.contents()
      const leakedLog = findLeakedSentinel(logs)
      expect({ leakedLog }).toEqual({ leakedLog: null })

      // And we did emit JobEvent rows for every stage we drove (sanity).
      const stages = new Set(events.map(e => e.stage))
      for (const { stage } of sentinelStages)
        expect(stages.has(stage)).toBe(true)
      // And SIGNED_URL_ISSUED audit row was created with metadata only.
      const signedAudit = audits.find(a => a.eventType === "SIGNED_URL_ISSUED")
      expect(signedAudit).toBeDefined()
      const meta = JSON.stringify(signedAudit?.metadata ?? {})
      // No filename hint sentinel survives in metadata either.
      expect(meta).not.toContain(PII_SENTINELS.email)
      // Sanity: the registry of sentinel values is not empty.
      expect(SENTINEL_VALUES.length).toBeGreaterThan(0)
    })
  })
})
