import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  Param,
  UseGuards
} from "@nestjs/common"
import { Test } from "@nestjs/testing"
import * as request from "supertest"

import { GlobalRole } from "src/common/constants/roles.constants"
import { CurrentUser } from "src/common/decorators/user.decorator"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { DatasetVersionActionsService } from "./dataset-version-actions.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import { DatasetWorkflowPermissionService } from "./policies/dataset-workflow-permission.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"

type SuperTestTarget = Parameters<typeof request>[0]

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const DATASET_ID = "dataset_1"
const VERSION_ID = "dv_1"

const project: ProjectRecord = {
  createdAt: "2026-05-26T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud Detection",
  organizationId: ORG_ID,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "fraud-detection",
  updatedAt: "2026-05-26T00:00:00.000Z"
}

const dataset: DatasetRecord = {
  createdAt: "2026-05-26T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  domain: "fraud_detection",
  id: DATASET_ID,
  modalities: ["tabular"],
  name: "Transactions",
  primaryTaskType: "classification",
  projectId: PROJECT_ID,
  riskProfile: "MVP_SAFE",
  slug: "transactions",
  status: "ACTIVE",
  targetLabel: "is_fraud",
  updatedAt: "2026-05-26T00:00:00.000Z"
}

const version: DatasetVersionRecord = {
  createdAt: "2026-05-26T00:00:00.000Z",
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
  state: DatasetVersionState.RAW,
  summary: null,
  updatedAt: "2026-05-26T00:00:00.000Z",
  versionName: "v1"
}

const memberMembership: MembershipRecord = {
  id: "m_member",
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  role: GlobalRole.ML_ENGINEER,
  userId: "user_caller"
}

/**
 * Lightweight stub guard that injects a synthetic CurrentUserPayload from
 * request headers so the test can exercise the controller without loading
 * AppModule (which pulls heavy dependencies like aws-sdk).
 */
class TestAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string>
      user?: CurrentUserPayload
    }>()
    const id = request.headers["x-test-user-id"]
    const role = request.headers["x-test-user-role"] as GlobalRole | undefined
    if (id && role) {
      request.user = { email: `${id}@example.test`, id, role }
    }
    return true
  }
}

@Controller()
@UseGuards(TestAuthGuard)
class AvailableActionsTestController {
  constructor(private readonly actionsService: DatasetVersionActionsService) {}

  @Get("dataset-versions/:versionId/available-actions")
  getAvailableActions(
    @Param("versionId") versionId: string,
    @CurrentUser() user: CurrentUserPayload
  ) {
    return this.actionsService.getAvailableActions(versionId, user)
  }
}

describe("GET /dataset-versions/:versionId/available-actions API", () => {
  let app: INestApplication | undefined

  const getServer = (): SuperTestTarget => {
    if (!app) throw new Error("Nest application was not initialized")
    return app.getHttpServer() as unknown as SuperTestTarget
  }

  const prisma = {
    dataset: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === DATASET_ID ? dataset : null)
      )
    },
    datasetVersion: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === VERSION_ID ? version : null)
      )
    },
    membership: {
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        if (where.userId !== "user_caller") return Promise.resolve([])
        if (where.projectId === null) return Promise.resolve([])
        return Promise.resolve([memberMembership])
      })
    },
    project: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === PROJECT_ID ? project : null)
      )
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AvailableActionsTestController],
      providers: [
        DatasetVersionActionsService,
        DatasetWorkflowPermissionService,
        ProjectWorkspacePermissionService,
        { provide: PrismaService, useValue: prisma }
      ]
    }).compile()

    app = moduleRef.createNestApplication()
    app.setGlobalPrefix("api/v1")
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("returns the available-actions payload for ML_ENGINEER on RAW", async () => {
    const response = await request(getServer())
      .get(`/api/v1/dataset-versions/${VERSION_ID}/available-actions`)
      .set("x-test-user-id", "user_caller")
      .set("x-test-user-role", GlobalRole.ML_ENGINEER)
      .expect(200)

    const body = response.body as {
      availableActions: { canCreateExport: boolean; canRunAnalyze: boolean }
      datasetId: string
      datasetVersionId: string
      disabledReasons: { canCreateExport?: string }
      effectiveRoles: GlobalRole[]
      projectId: string
      state: DatasetVersionState
    }

    expect(body).toMatchObject({
      datasetId: DATASET_ID,
      datasetVersionId: VERSION_ID,
      effectiveRoles: [GlobalRole.ML_ENGINEER],
      projectId: PROJECT_ID,
      state: DatasetVersionState.RAW
    })
    expect(body.availableActions.canRunAnalyze).toBe(true)
    expect(body.availableActions.canCreateExport).toBe(false)
    expect(body.disabledReasons.canCreateExport).toEqual(expect.any(String))
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain("PERMISSION_DENIED")
    expect(serialized).not.toContain("HARD_BLOCKER_PRESENT")
    expect(serialized).not.toContain("X-DataForge-Signature")
    expect(serialized).not.toContain("Bearer ")
  })

  it("returns 404 for unknown dataset version", async () => {
    await request(getServer())
      .get("/api/v1/dataset-versions/unknown/available-actions")
      .set("x-test-user-id", "user_caller")
      .set("x-test-user-role", GlobalRole.ML_ENGINEER)
      .expect(404)
  })
})
