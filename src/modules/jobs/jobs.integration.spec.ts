import {
  ConflictException,
  ForbiddenException,
  NotFoundException
} from "@nestjs/common"

import { GlobalRole } from "src/common/constants/roles.constants"
import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  JobEventRecord,
  JobEventWriteData,
  MembershipRecord,
  PlatformJobRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { JobEventService } from "./job-event.service"
import { JobsService } from "./jobs.service"
import { PlatformJobStatus } from "./job-state-machine"

const ORG_ID = "org_1"
const PROJECT_ID = "project_1"
const JOB_ID = "job_1"

const project: ProjectRecord = {
  createdAt: "2026-05-27T00:00:00.000Z",
  createdByUserId: "user_creator",
  description: null,
  id: PROJECT_ID,
  name: "Fraud Detection",
  organizationId: ORG_ID,
  policyVersion: "mvp_safe_v1",
  riskProfile: "MVP_SAFE",
  slug: "fraud-detection",
  updatedAt: "2026-05-27T00:00:00.000Z"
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

const outsiderUser: CurrentUserPayload = {
  email: "outsider@example.test",
  id: "user_outsider",
  role: GlobalRole.ML_ENGINEER
}

function buildJob(
  overrides: Partial<PlatformJobRecord> = {}
): PlatformJobRecord {
  return {
    createdAt: "2026-05-27T00:00:00.000Z",
    finishedAt: null,
    id: JOB_ID,
    jobType: "ANALYZE_ONLY",
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    requestedByUserId: memberUser.id,
    startedAt: null,
    status: PlatformJobStatus.QUEUED,
    updatedAt: "2026-05-27T00:00:00.000Z",
    ...overrides
  }
}

interface PrismaStub {
  $transaction: jest.Mock
  jobEvent: { create: jest.Mock; findMany: jest.Mock }
  membership: { findMany: jest.Mock }
  platformJob: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock }
  project: { findUnique: jest.Mock }
}

function createServices(prisma: PrismaStub): {
  jobEventService: JobEventService
  jobsService: JobsService
} {
  const projectPermissions = new ProjectWorkspacePermissionService(
    prisma as unknown as ConstructorParameters<
      typeof ProjectWorkspacePermissionService
    >[0]
  )
  const jobEventService = new JobEventService(
    prisma as unknown as ConstructorParameters<typeof JobEventService>[0]
  )
  const jobsService = new JobsService(
    jobEventService,
    prisma as unknown as ConstructorParameters<typeof JobsService>[1],
    projectPermissions
  )
  return { jobEventService, jobsService }
}

describe("JobsModule integration", () => {
  let prisma: PrismaStub
  let jobs: Map<string, PlatformJobRecord>
  let events: JobEventRecord[]
  let memberships: MembershipRecord[]

  beforeEach(() => {
    jobs = new Map<string, PlatformJobRecord>()
    events = []
    memberships = [memberMembership]

    prisma = {
      $transaction: jest.fn(<T>(fn: (tx: PrismaStub) => Promise<T>) =>
        fn(prisma)
      ),
      jobEvent: {
        create: jest.fn(({ data }: { data: JobEventWriteData }) => {
          const row: JobEventRecord = {
            ...data,
            artifactIds: data.artifactIds ?? [],
            createdAt: new Date().toISOString(),
            id: `event_${events.length + 1}`
          }
          events.push(row)
          return Promise.resolve(row)
        }),
        findMany: jest.fn(({ where }: { where: { platformJobId: string } }) =>
          Promise.resolve(
            events.filter(e => e.platformJobId === where.platformJobId)
          )
        )
      },
      membership: {
        findMany: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          const userId = where.userId as string
          if (where.projectId === null) {
            return Promise.resolve(
              memberships.filter(
                m => m.projectId === null && m.userId === userId
              )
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
      platformJob: {
        findMany: jest.fn(({ where }: { where: { projectId: string } }) =>
          Promise.resolve(
            [...jobs.values()].filter(j => j.projectId === where.projectId)
          )
        ),
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(jobs.get(where.id) ?? null)
        ),
        update: jest.fn(
          ({
            data,
            where
          }: {
            data: Record<string, unknown>
            where: { id: string }
          }) => {
            const existing = jobs.get(where.id)
            if (!existing) throw new Error(`job ${where.id} not found`)
            const updated = {
              ...existing,
              ...data,
              updatedAt: new Date().toISOString()
            } as PlatformJobRecord
            jobs.set(where.id, updated)
            return Promise.resolve(updated)
          }
        )
      },
      project: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === PROJECT_ID ? project : null)
        )
      }
    }
  })

  it("returns job DTO with derived progress and stageLabel for project member", async () => {
    jobs.set(
      JOB_ID,
      buildJob({
        progress: 55,
        stage: "TABULAR_PROFILE_COMPLETED",
        startedAt: "2026-05-27T00:00:01.000Z",
        status: PlatformJobStatus.RUNNING
      })
    )
    const { jobsService } = createServices(prisma)

    const dto = await jobsService.getById(JOB_ID, memberUser)

    expect(dto.id).toBe(JOB_ID)
    expect(dto.status).toBe(PlatformJobStatus.RUNNING)
    expect(dto.stage).toBe("TABULAR_PROFILE_COMPLETED")
    expect(dto.stageLabel).toBe("Tabular profile completed")
    expect(dto.progress).toBe(55)
    expect(dto.stepCount).toBeGreaterThan(0)
  })

  it("rejects access for users without project membership with NotFound on project", async () => {
    jobs.set(JOB_ID, buildJob())
    const { jobsService } = createServices(prisma)
    await expect(
      jobsService.getById(JOB_ID, outsiderUser)
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it("returns 404 for unknown jobs", async () => {
    const { jobsService } = createServices(prisma)
    await expect(
      jobsService.getById("missing", memberUser)
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it("lists events ordered by createdAt for an authorized member", async () => {
    jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))
    events.push(
      {
        artifactIds: [],
        createdAt: "2026-05-27T00:00:00.001Z",
        id: "e1",
        platformJobId: JOB_ID,
        stage: "QUEUED",
        status: PlatformJobStatus.QUEUED
      },
      {
        artifactIds: [],
        createdAt: "2026-05-27T00:00:00.002Z",
        id: "e2",
        platformJobId: JOB_ID,
        stage: "INGESTING",
        status: PlatformJobStatus.RUNNING
      }
    )
    const { jobsService } = createServices(prisma)

    const list = await jobsService.listEvents(JOB_ID, memberUser)
    expect(list.map(item => item.stage)).toEqual(["QUEUED", "INGESTING"])
  })

  describe("JobEventService append", () => {
    it("appends event and transitions QUEUED -> RUNNING", async () => {
      jobs.set(JOB_ID, buildJob())
      const { jobEventService } = createServices(prisma)

      const result = await jobEventService.append({
        platformJobId: JOB_ID,
        progress: 10,
        stage: "INGESTING",
        status: PlatformJobStatus.RUNNING
      })

      expect(result.duplicateTerminal).toBe(false)
      expect(result.event.stage).toBe("INGESTING")
      expect(result.job.status).toBe(PlatformJobStatus.RUNNING)
      expect(result.job.startedAt).toBeDefined()
      expect(events).toHaveLength(1)
    })

    it("blocks RUNNING transition after COMPLETED with JOB_TERMINAL", async () => {
      jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.COMPLETED }))
      const { jobEventService } = createServices(prisma)

      try {
        await jobEventService.append({
          platformJobId: JOB_ID,
          stage: "INGESTING",
          status: PlatformJobStatus.RUNNING
        })
        throw new Error("should not reach here")
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException)
        if (error instanceof ConflictException) {
          const response = error.getResponse() as { code?: string }
          expect(response.code).toBe("JOB_TERMINAL")
        }
      }
      // No event should be appended on a rejected transition.
      expect(events).toHaveLength(0)
    })

    it("treats duplicate terminal events as idempotent (recorded but ignored)", async () => {
      jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.COMPLETED }))
      const { jobEventService } = createServices(prisma)

      const result = await jobEventService.append({
        platformJobId: JOB_ID,
        stage: "FINALIZING",
        status: PlatformJobStatus.COMPLETED
      })
      expect(result.duplicateTerminal).toBe(true)
      // Event still recorded for observability but PlatformJob unchanged.
      expect(events).toHaveLength(1)
      expect(jobs.get(JOB_ID)?.status).toBe(PlatformJobStatus.COMPLETED)
    })

    it("snaps progress to 100 and sets finishedAt on COMPLETED transition", async () => {
      jobs.set(
        JOB_ID,
        buildJob({
          progress: 75,
          stage: "BUILDING_EVIDENCE",
          status: PlatformJobStatus.RUNNING
        })
      )
      const { jobEventService } = createServices(prisma)

      const result = await jobEventService.append({
        platformJobId: JOB_ID,
        stage: "FINALIZING",
        status: PlatformJobStatus.COMPLETED
      })

      expect(result.job.status).toBe(PlatformJobStatus.COMPLETED)
      expect(result.job.progress).toBe(100)
      expect(result.job.finishedAt).toBeDefined()
    })
  })

  describe("cancel", () => {
    it("transitions QUEUED job directly to CANCELLED", async () => {
      jobs.set(JOB_ID, buildJob())
      const { jobsService } = createServices(prisma)

      const dto = await jobsService.cancel(JOB_ID, memberUser)
      expect(dto.status).toBe(PlatformJobStatus.CANCELLED)
    })

    it("transitions RUNNING job to CANCELLING (not directly CANCELLED)", async () => {
      jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.RUNNING }))
      const { jobsService } = createServices(prisma)

      const dto = await jobsService.cancel(JOB_ID, memberUser)
      expect(dto.status).toBe(PlatformJobStatus.CANCELLING)
    })

    it("rejects cancel for terminal jobs with JOB_TERMINAL", async () => {
      jobs.set(JOB_ID, buildJob({ status: PlatformJobStatus.COMPLETED }))
      const { jobsService } = createServices(prisma)
      await expect(
        jobsService.cancel(JOB_ID, memberUser)
      ).rejects.toBeInstanceOf(ConflictException)
    })

    it("rejects cancel for users without DATASET_ANALYZE permission", async () => {
      jobs.set(JOB_ID, buildJob())
      memberships = [
        {
          id: "m_viewer",
          organizationId: ORG_ID,
          projectId: PROJECT_ID,
          role: GlobalRole.VIEWER,
          userId: "user_viewer"
        }
      ]
      const { jobsService } = createServices(prisma)
      const viewerUser: CurrentUserPayload = {
        email: "viewer@example.test",
        id: "user_viewer",
        role: GlobalRole.VIEWER
      }
      await expect(
        jobsService.cancel(JOB_ID, viewerUser)
      ).rejects.toBeInstanceOf(ForbiddenException)
    })
  })
})
