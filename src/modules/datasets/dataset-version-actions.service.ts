import { Injectable, NotFoundException } from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import { DatasetVersionState } from "./dataset-version-state-machine"
import type {
  DatasetVersionAvailableActionsMapDto,
  DatasetVersionAvailableActionsResponseDto,
  DatasetVersionDisabledReasonsMapDto
} from "./dto/dataset-version-available-actions.dto"
import type {
  ActionPlanContext,
  ArtifactWorkflowContext,
  DatasetWorkflowDecision,
  DatasetWorkflowDecisionInput
} from "./policies/dataset-workflow-permission.service"
import {
  DatasetWorkflowPermissionService,
  WorkflowGate
} from "./policies/dataset-workflow-permission.service"

interface DatasetVersionActionsPrismaClient {
  dataset: {
    findUnique(args: { where: { id: string } }): Promise<DatasetRecord | null>
  }
  datasetVersion: {
    findUnique(args: {
      where: { id: string }
    }): Promise<DatasetVersionRecord | null>
  }
  membership: {
    findMany(args: {
      where: {
        organizationId?: string
        projectId?: null | string
        userId: string
      }
    }): Promise<
      {
        id: string
        organizationId: string
        projectId?: null | string
        role: string
        userId: string
      }[]
    >
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

/**
 * Optional workflow context resolved from upstream services (action plan,
 * approval, artifact). Today we render available-actions without a
 * preselected ActionPlan/Artifact since those modules are not yet wired in;
 * passing the context here keeps the service forward-compatible with
 * TASK-019 (ActionPlan APIs) and TASK-021 (artifacts visibility).
 */
export interface AvailableActionsLookupOptions {
  actionPlan?: ActionPlanContext
  artifact?: ArtifactWorkflowContext
  validationGatesPassed?: boolean
}

const ACTION_KEYS = [
  "canApproveDataQuality",
  "canApprovePrivacyRisk",
  "canCreateActionPlan",
  "canCreateExport",
  "canExecuteActionPlan",
  "canPromoteVersion",
  "canRequestApproval",
  "canRunAnalyze",
  "canViewRestrictedArtifacts"
] as const

type ActionKey = (typeof ACTION_KEYS)[number]

/**
 * Friendly messages mapped from internal gate codes. Wording is intentionally
 * generic so the frontend can use them as tooltips without leaking workflow
 * internals.
 */
const GATE_MESSAGES: Record<string, string> = {
  [WorkflowGate.ACTION_PLAN_NOT_APPROVED]:
    "ActionPlan requires approval before execution.",
  [WorkflowGate.ACTION_PLAN_NOT_EXECUTABLE]:
    "No executable ActionPlan is available.",
  [WorkflowGate.APPROVAL_NOT_PENDING]:
    "No approval is currently pending for this ActionPlan.",
  [WorkflowGate.APPROVER_ROLE_MISSING]:
    "User does not have the required approver role.",
  [WorkflowGate.CONFIG_HASH_INVALIDATED]:
    "ActionPlan configuration changed; previous approval is no longer valid.",
  [WorkflowGate.EXPORT_NOT_ELIGIBLE]:
    "Only training-ready versions can be exported.",
  [WorkflowGate.HARD_BLOCKER_PRESENT]:
    "A hard blocker prevents this action and cannot be overridden.",
  [WorkflowGate.PERMISSION_DENIED]: "User does not have access to this action.",
  [WorkflowGate.PROMOTION_NOT_ELIGIBLE]:
    "Validation gates have not passed for this dataset version.",
  [WorkflowGate.SELF_APPROVAL_NOT_ALLOWED]:
    "Users cannot approve their own ActionPlan.",
  [WorkflowGate.VERSION_STATE_CONFLICT]:
    "Action is not allowed in the current dataset version state.",
  [WorkflowGate.VERSION_TERMINAL]: "Dataset version is in a terminal state."
}

/**
 * DatasetVersionActionsService renders the frontend-facing
 * `available-actions` payload for a DatasetVersion. It composes the existing
 * `DatasetWorkflowPermissionService` decisions for every action surfaced to
 * the UI and returns a payload free of secrets, signatures or internal
 * policy payloads.
 *
 * The frontend should not duplicate the role matrix; it must drive button
 * state from this response.
 */
@Injectable()
export class DatasetVersionActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly workflowPermissions: DatasetWorkflowPermissionService
  ) {}

  async getAvailableActions(
    versionId: string,
    user: CurrentUserPayload,
    options: AvailableActionsLookupOptions = {}
  ): Promise<DatasetVersionAvailableActionsResponseDto> {
    const version = await this.db.datasetVersion.findUnique({
      where: { id: versionId }
    })
    if (!version) {
      throw new NotFoundException("Dataset version not found")
    }
    const dataset = await this.db.dataset.findUnique({
      where: { id: version.datasetId }
    })
    if (!dataset) {
      throw new NotFoundException("Dataset not found")
    }
    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) {
      throw new NotFoundException("Project not found")
    }

    const projectMemberships = await this.db.membership.findMany({
      where: { projectId: project.id, userId: user.id }
    })
    const orgMemberships = await this.db.membership.findMany({
      where: {
        organizationId: project.organizationId,
        projectId: null,
        userId: user.id
      }
    })
    const access = this.projectWorkspacePermissions.computeEffectiveAccess(
      [...projectMemberships, ...orgMemberships],
      project.id
    )
    if (!access.hasProjectAccess) {
      // Treat lack of access the same as not-found to avoid leaking
      // existence of restricted versions across organizations.
      throw new NotFoundException("Dataset version not found")
    }

    const state = version.state as DatasetVersionState

    const baseInput: DatasetWorkflowDecisionInput = {
      access,
      context: {
        actionPlan: options.actionPlan,
        artifact: options.artifact,
        datasetId: dataset.id,
        organizationId: project.organizationId,
        projectId: project.id,
        validationGatesPassed: options.validationGatesPassed,
        version: {
          createdByUserId: version.createdByUserId,
          state,
          versionId: version.id
        }
      },
      user
    }

    const decisions: Record<ActionKey, DatasetWorkflowDecision> = {
      canApproveDataQuality:
        this.workflowPermissions.canApproveDataQuality(baseInput),
      canApprovePrivacyRisk:
        this.workflowPermissions.canApprovePrivacyRisk(baseInput),
      canCreateActionPlan:
        this.workflowPermissions.canPreviewActionPlan(baseInput),
      canCreateExport: this.workflowPermissions.canCreateExport(baseInput),
      canExecuteActionPlan:
        this.workflowPermissions.canExecuteActionPlan(baseInput),
      canPromoteVersion: this.workflowPermissions.canPromoteVersion(baseInput),
      canRequestApproval:
        this.workflowPermissions.canRequestApproval(baseInput),
      canRunAnalyze: this.workflowPermissions.canRunAnalyze(baseInput),
      canViewRestrictedArtifacts:
        this.workflowPermissions.canViewRestrictedArtifacts(baseInput)
    }

    const availableActions: DatasetVersionAvailableActionsMapDto = {
      canApproveDataQuality: decisions.canApproveDataQuality.allowed,
      canApprovePrivacyRisk: decisions.canApprovePrivacyRisk.allowed,
      canCreateActionPlan: decisions.canCreateActionPlan.allowed,
      canCreateExport: decisions.canCreateExport.allowed,
      canExecuteActionPlan: decisions.canExecuteActionPlan.allowed,
      canPromoteVersion: decisions.canPromoteVersion.allowed,
      canRequestApproval: decisions.canRequestApproval.allowed,
      canRunAnalyze: decisions.canRunAnalyze.allowed,
      canViewRestrictedArtifacts: decisions.canViewRestrictedArtifacts.allowed
    }

    const disabledReasons: DatasetVersionDisabledReasonsMapDto = {}
    for (const key of ACTION_KEYS) {
      const decision = decisions[key]
      if (!decision.allowed) {
        disabledReasons[key] = friendlyMessage(decision)
      }
    }

    return {
      availableActions,
      datasetId: dataset.id,
      datasetVersionId: version.id,
      disabledReasons,
      effectiveRoles: access.roles,
      projectId: project.id,
      state
    }
  }

  private get db(): DatasetVersionActionsPrismaClient {
    return this.prisma as unknown as DatasetVersionActionsPrismaClient
  }
}

function friendlyMessage(decision: DatasetWorkflowDecision): string {
  if (!decision.allowed && decision.reason) {
    return GATE_MESSAGES[decision.reason] ?? "Action is not allowed."
  }
  return decision.message ?? "Action is not allowed."
}
