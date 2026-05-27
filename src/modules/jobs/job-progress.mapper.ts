import { PlatformJobStatus } from "./job-state-machine"
import { TERMINAL_PLATFORM_JOB_STATUSES } from "./job-state-machine"

/**
 * Step-based progress strategy (PRD §3.3.1 MVP Step-Based Progress).
 *
 * Backend reports two complementary progress signals to the frontend:
 *
 *   - `progress`: 0..100 percent, monotonically non-decreasing while the job
 *     is non-terminal. Terminal states snap progress to 100 for COMPLETED and
 *     keep last reported value for FAILED/CANCELLED.
 *   - `step`: an ordered named stage from a fixed plan, plus stepIndex /
 *     stepCount badges for the UI.
 *
 * The mapper is pure and deterministic so it can be reused from the analyze
 * service, the internal status bridge controller and the public job APIs
 * without duplicating logic.
 */

export interface JobStepDefinition {
  /** Stage identifier emitted by Python or backend. */
  stage: string
  /** Friendly display label for the UI (no internal codes). */
  label: string
  /** End of step expressed as percent of total job progress (0..100). */
  endPercent: number
}

export interface JobProgressInput {
  status: PlatformJobStatus
  stage?: null | string
  reportedProgress?: null | number
  reportedStepIndex?: null | number
  reportedStepCount?: null | number
}

export interface JobProgressView {
  progress: number
  stage: null | string
  stageLabel: null | string
  stepCount: null | number
  stepIndex: null | number
}

/**
 * Default progress plan for ANALYZE_ONLY (PRD §3.3 with PRD §3.3.1 step-based
 * progress; mapping fixed by TASK-018 acceptance criteria). Each step's
 * endPercent represents the progress percent reached once the step finishes
 * successfully.
 */
export const ANALYZE_ONLY_PROGRESS_PLAN: readonly JobStepDefinition[] =
  Object.freeze([
    Object.freeze({
      endPercent: 5,
      label: "Analyze started",
      stage: "ANALYZE_STARTED"
    }),
    Object.freeze({
      endPercent: 15,
      label: "Archive validated",
      stage: "ARCHIVE_VALIDATED"
    }),
    Object.freeze({
      endPercent: 25,
      label: "Raw manifest created",
      stage: "RAW_MANIFEST_CREATED"
    }),
    Object.freeze({
      endPercent: 45,
      label: "Tabular profile completed",
      stage: "TABULAR_PROFILE_COMPLETED"
    }),
    Object.freeze({
      endPercent: 60,
      label: "Evidence bundle created",
      stage: "EVIDENCE_BUNDLE_CREATED"
    }),
    Object.freeze({
      endPercent: 75,
      label: "Decision report created",
      stage: "DECISION_REPORT_CREATED"
    }),
    Object.freeze({
      endPercent: 90,
      label: "Review queue created",
      stage: "REVIEW_QUEUE_CREATED"
    }),
    Object.freeze({
      endPercent: 100,
      label: "Analyze completed",
      stage: "ANALYZE_COMPLETED"
    })
  ])

/**
 * Computes a frontend-friendly progress view from a stage/progress signal.
 *
 * Rules:
 *   - terminal COMPLETED snaps progress to 100;
 *   - terminal FAILED/CANCELLED returns the last known progress (or 0);
 *   - if Python emits explicit stepIndex/stepCount or progress, we trust it;
 *   - otherwise we derive percent from the matched step's endPercent;
 *   - unknown stage -> stageLabel falls back to a humanized stage string;
 *   - progress never exceeds 100 nor goes negative.
 */
export function deriveJobProgressView(
  input: JobProgressInput,
  plan: readonly JobStepDefinition[] = ANALYZE_ONLY_PROGRESS_PLAN
): JobProgressView {
  const stage = input.stage ?? null
  const planStepIndex =
    stage !== null ? plan.findIndex(step => step.stage === stage) : -1
  const planStep = planStepIndex >= 0 ? plan[planStepIndex] : null

  let progress: number
  if (input.status === PlatformJobStatus.COMPLETED) {
    progress = 100
  } else if (TERMINAL_PLATFORM_JOB_STATUSES.has(input.status)) {
    progress = clamp(input.reportedProgress ?? 0)
  } else if (
    typeof input.reportedProgress === "number" &&
    Number.isFinite(input.reportedProgress)
  ) {
    progress = clamp(input.reportedProgress)
  } else if (planStep !== null) {
    progress = clamp(planStep.endPercent)
  } else {
    progress = 0
  }

  const stepIndex =
    typeof input.reportedStepIndex === "number"
      ? Math.max(0, Math.floor(input.reportedStepIndex))
      : planStepIndex >= 0
        ? planStepIndex
        : null
  const stepCount =
    typeof input.reportedStepCount === "number"
      ? Math.max(1, Math.floor(input.reportedStepCount))
      : plan.length > 0
        ? plan.length
        : null

  const stageLabel = planStep
    ? planStep.label
    : stage
      ? humanizeStage(stage)
      : null

  return {
    progress,
    stage,
    stageLabel,
    stepCount,
    stepIndex
  }
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 100) return 100
  return Math.round(value)
}

function humanizeStage(stage: string): string {
  return stage
    .toLowerCase()
    .split(/[_\s-]+/u)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}
