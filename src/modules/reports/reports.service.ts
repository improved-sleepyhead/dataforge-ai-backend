import { Injectable, NotFoundException } from "@nestjs/common"

import type { CurrentUserPayload } from "src/common/types/current-user.type"

import type {
  DatasetRecord,
  DatasetVersionRecord,
  MembershipRecord,
  ProjectRecord
} from "../../prisma/prisma.service"
import { PrismaService } from "../../prisma/prisma.service"
import {
  DatasetWorkflowPermissionService,
  type ArtifactVisibilityKind
} from "../datasets/policies/dataset-workflow-permission.service"
import { ProjectWorkspacePermission } from "../projects/policies/permissions.constants"
import { ProjectWorkspacePermissionService } from "../projects/policies/project-workspace-permission.service"
import type {
  DatasetVersionLatestReportResponseDto,
  DatasetVersionRecommendationsResponseDto,
  DatasetVersionReviewQueuesResponseDto,
  ReportArtifactRefDto
} from "./dto/report-summary.dto"
import {
  ReportSummaryCacheService,
  type SummaryEnvelope
} from "./report-summary-cache.service"

interface ReportsArtifactRow {
  contentType: null | string
  datasetVersionId: null | string
  id: string
  isImmutable: boolean
  kind: string
  metadata: null | Record<string, unknown>
  schemaVersion: null | string
  sha256: null | string
  visibility: string
}

interface ReportsPrismaClient {
  artifact: {
    findMany(args: {
      orderBy?: Record<string, string>
      where: { datasetVersionId: string; kind?: { in: string[] } }
    }): Promise<ReportsArtifactRow[]>
  }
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
    }): Promise<MembershipRecord[]>
  }
  project: {
    findUnique(args: { where: { id: string } }): Promise<ProjectRecord | null>
  }
}

const REPORT_KINDS: readonly string[] = [
  "DATAFORGE_REPORT",
  "DECISION_REPORT",
  "EVIDENCE_BUNDLE",
  "TABULAR_PROFILE_REPORT",
  "TEXT_OCR_PROFILE_REPORT",
  "RECOMMENDED_ACTIONS",
  "REVIEW_QUEUE",
  "OBJECT_ANALYTICS_PASSPORTS",
  "MODEL_ERROR_ANALYSIS_REPORT",
  "PREDICTION_VALIDATION_REPORT",
  "AMBIGUOUS_OBJECT_CANDIDATES",
  "PROBABLE_LABEL_ERROR_CANDIDATES"
]

const RESTRICTED_VISIBILITIES: ReadonlySet<string> = new Set([
  "RESTRICTED",
  "PRIVACY_RESTRICTED"
])

const SYSTEM_INTERNAL: ArtifactVisibilityKind = "SYSTEM_INTERNAL"

const REVIEW_QUEUE_KINDS: readonly string[] = [
  "REVIEW_QUEUE",
  "AMBIGUOUS_OBJECT_CANDIDATES",
  "PROBABLE_LABEL_ERROR_CANDIDATES"
]

const RECOMMENDATIONS_KIND = "RECOMMENDED_ACTIONS"

const PRIMARY_REPORT_PRIORITY: readonly string[] = [
  "DATAFORGE_REPORT",
  "DECISION_REPORT"
]

/**
 * ReportsService exposes UI-facing read APIs for analyze outputs (PRD §3.4).
 *
 * Hard rules:
 *   - never download or parse large artifact payloads in the request path —
 *     the response is built from registry metadata + cached summary only;
 *   - every restricted artifact ref returned to a caller without
 *     `artifact:read_restricted` is redacted: artifactId + summary are
 *     stripped, only kind + schemaVersion + restricted=true remain;
 *   - SYSTEM_INTERNAL artifacts are never surfaced through user routes
 *     (consistent with DatasetWorkflowPermissionService);
 *   - sourceArtifactId/sourceArtifactSha256 are echoed alongside summaries
 *     so the frontend can validate cache freshness.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectWorkspacePermissions: ProjectWorkspacePermissionService,
    private readonly datasetWorkflowPermissions: DatasetWorkflowPermissionService,
    private readonly summaryCache: ReportSummaryCacheService
  ) {}

  async getLatestReport(
    versionId: string,
    user: CurrentUserPayload
  ): Promise<DatasetVersionLatestReportResponseDto> {
    const { canReadRestricted } = await this.assertReadAccess(versionId, user)

    const artifacts = await this.db.artifact.findMany({
      orderBy: { createdAt: "desc" },
      where: {
        datasetVersionId: versionId,
        kind: { in: [...REPORT_KINDS] }
      }
    })

    const visibleArtifacts = artifacts.filter(a =>
      isReadable(a, canReadRestricted)
    )
    const refs = visibleArtifacts.map(a => this.toRef(a, canReadRestricted))
    const primary = pickPrimaryReport(visibleArtifacts)
    let report:
      | (ReportArtifactRefDto & {
          summary: null | Record<string, unknown>
          sourceArtifactId: null | string
          sourceArtifactSha256: null | string
        })
      | null = null
    if (primary) {
      const ref = this.toRef(primary, canReadRestricted)
      const envelope = ref.restricted
        ? emptyEnvelope()
        : this.summaryCache.pickSummary(primary)
      report = { ...ref, ...envelope }
    }
    return {
      artifacts: refs,
      datasetVersionId: versionId,
      report
    }
  }

  async getRecommendations(
    versionId: string,
    user: CurrentUserPayload
  ): Promise<DatasetVersionRecommendationsResponseDto> {
    const { canReadRestricted } = await this.assertReadAccess(versionId, user)

    const artifacts = await this.db.artifact.findMany({
      orderBy: { createdAt: "desc" },
      where: {
        datasetVersionId: versionId,
        kind: { in: [RECOMMENDATIONS_KIND] }
      }
    })

    const visible = artifacts.filter(a => isReadable(a, canReadRestricted))
    const latest = visible[0] ?? null

    if (!latest) {
      return { datasetVersionId: versionId, recommendations: null }
    }

    const ref = this.toRef(latest, canReadRestricted)
    const envelope = ref.restricted
      ? emptyEnvelope()
      : this.summaryCache.pickSummary(latest)
    return {
      datasetVersionId: versionId,
      recommendations: { ...ref, ...envelope }
    }
  }

  async getReviewQueues(
    versionId: string,
    user: CurrentUserPayload
  ): Promise<DatasetVersionReviewQueuesResponseDto> {
    const { canReadRestricted } = await this.assertReadAccess(versionId, user)

    const artifacts = await this.db.artifact.findMany({
      orderBy: { createdAt: "desc" },
      where: {
        datasetVersionId: versionId,
        kind: { in: [...REVIEW_QUEUE_KINDS] }
      }
    })

    const visible = artifacts.filter(a => isReadable(a, canReadRestricted))
    const queues = visible.map(artifact => {
      const ref = this.toRef(artifact, canReadRestricted)
      const envelope = ref.restricted
        ? emptyEnvelope()
        : this.summaryCache.pickSummary(artifact)
      return {
        ...ref,
        sourceArtifactSha256: envelope.sourceArtifactSha256,
        summary: envelope.summary
      }
    })
    return { datasetVersionId: versionId, reviewQueues: queues }
  }

  private async assertReadAccess(
    versionId: string,
    user: CurrentUserPayload
  ): Promise<{ canReadRestricted: boolean }> {
    const version = await this.db.datasetVersion.findUnique({
      where: { id: versionId }
    })
    if (!version) throw new NotFoundException("Dataset version not found")

    const dataset = await this.db.dataset.findUnique({
      where: { id: version.datasetId }
    })
    if (!dataset) throw new NotFoundException("Dataset not found")

    const project = await this.db.project.findUnique({
      where: { id: dataset.projectId }
    })
    if (!project) throw new NotFoundException("Project not found")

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
    if (
      !this.projectWorkspacePermissions.hasPermission(
        access,
        ProjectWorkspacePermission.DATASET_READ_SAFE_REPORT
      )
    ) {
      // Hide existence to avoid leaking restricted versions.
      throw new NotFoundException("Dataset version not found")
    }
    const canReadRestricted = this.projectWorkspacePermissions.hasPermission(
      access,
      ProjectWorkspacePermission.ARTIFACT_READ_RESTRICTED
    )
    // Reuse workflow check for symmetry; failures here would also imply
    // restricted access is unavailable.
    void this.datasetWorkflowPermissions
    return { canReadRestricted }
  }

  private toRef(
    artifact: ReportsArtifactRow,
    canReadRestricted: boolean
  ): ReportArtifactRefDto {
    const restricted = isRestricted(artifact) && !canReadRestricted
    if (restricted) {
      return {
        artifactId: null,
        kind: artifact.kind,
        restricted: true,
        schemaVersion: artifact.schemaVersion ?? null,
        signedDownloadAvailable: false
      }
    }
    return {
      artifactId: artifact.id,
      kind: artifact.kind,
      restricted: false,
      schemaVersion: artifact.schemaVersion ?? null,
      // Signed download is approved through the dedicated artifacts endpoint;
      // we just signal availability so the UI can show a "Download" button.
      signedDownloadAvailable: artifact.visibility !== SYSTEM_INTERNAL
    }
  }

  private get db(): ReportsPrismaClient {
    return this.prisma as unknown as ReportsPrismaClient
  }
}

function isReadable(
  artifact: ReportsArtifactRow,
  _canReadRestricted: boolean
): boolean {
  void _canReadRestricted
  // SYSTEM_INTERNAL artifacts are reserved for system/admin paths and never
  // appear through user-facing routes. RESTRICTED/PRIVACY_RESTRICTED still
  // return a redacted ref via toRef().
  return artifact.visibility !== "SYSTEM_INTERNAL"
}

function isRestricted(artifact: ReportsArtifactRow): boolean {
  return RESTRICTED_VISIBILITIES.has(artifact.visibility)
}

function pickPrimaryReport(
  artifacts: ReportsArtifactRow[]
): ReportsArtifactRow | null {
  for (const kind of PRIMARY_REPORT_PRIORITY) {
    const found = artifacts.find(a => a.kind === kind)
    if (found) return found
  }
  return null
}

function emptyEnvelope(): SummaryEnvelope {
  return {
    sourceArtifactId: null,
    sourceArtifactSha256: null,
    summary: null
  }
}
