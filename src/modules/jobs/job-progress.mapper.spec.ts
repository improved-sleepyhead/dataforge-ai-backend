import {
  ANALYZE_ONLY_PROGRESS_PLAN,
  deriveJobProgressView
} from "./job-progress.mapper"
import { PlatformJobStatus } from "./job-state-machine"

describe("job-progress mapper", () => {
  it("snaps progress to 100 when status is COMPLETED", () => {
    const view = deriveJobProgressView({
      stage: "ANALYZE_COMPLETED",
      status: PlatformJobStatus.COMPLETED
    })
    expect(view.progress).toBe(100)
    expect(view.stageLabel).toBe("Analyze completed")
  })

  it("returns reported progress unchanged for FAILED and CANCELLED", () => {
    const failed = deriveJobProgressView({
      reportedProgress: 42,
      status: PlatformJobStatus.FAILED
    })
    expect(failed.progress).toBe(42)
    const cancelled = deriveJobProgressView({
      reportedProgress: 17,
      status: PlatformJobStatus.CANCELLED
    })
    expect(cancelled.progress).toBe(17)
  })

  it("derives percent from the matched plan step when reported progress is missing", () => {
    const view = deriveJobProgressView({
      stage: "TABULAR_PROFILE_COMPLETED",
      status: PlatformJobStatus.RUNNING
    })
    const planStep = ANALYZE_ONLY_PROGRESS_PLAN.find(
      step => step.stage === "TABULAR_PROFILE_COMPLETED"
    )
    expect(planStep).toBeDefined()
    expect(view.progress).toBe(planStep?.endPercent)
    expect(view.stageLabel).toBe("Tabular profile completed")
    expect(view.stepIndex).toBe(
      ANALYZE_ONLY_PROGRESS_PLAN.findIndex(
        step => step.stage === "TABULAR_PROFILE_COMPLETED"
      )
    )
    expect(view.stepCount).toBe(ANALYZE_ONLY_PROGRESS_PLAN.length)
  })

  it("respects explicit stepIndex/stepCount/progress when provided", () => {
    const view = deriveJobProgressView({
      reportedProgress: 73,
      reportedStepCount: 8,
      reportedStepIndex: 5,
      stage: "EVIDENCE_BUNDLE_CREATED",
      status: PlatformJobStatus.RUNNING
    })
    expect(view.progress).toBe(73)
    expect(view.stepIndex).toBe(5)
    expect(view.stepCount).toBe(8)
  })

  it("clamps progress between 0 and 100 and rounds to integer", () => {
    expect(
      deriveJobProgressView({
        reportedProgress: -5,
        status: PlatformJobStatus.RUNNING
      }).progress
    ).toBe(0)
    expect(
      deriveJobProgressView({
        reportedProgress: 150,
        status: PlatformJobStatus.RUNNING
      }).progress
    ).toBe(100)
    expect(
      deriveJobProgressView({
        reportedProgress: 42.6,
        status: PlatformJobStatus.RUNNING
      }).progress
    ).toBe(43)
  })

  it("humanizes unknown stages and keeps stage value untouched", () => {
    const view = deriveJobProgressView({
      stage: "CUSTOM_STAGE_NAME",
      status: PlatformJobStatus.RUNNING
    })
    expect(view.stage).toBe("CUSTOM_STAGE_NAME")
    expect(view.stageLabel).toBe("Custom Stage Name")
  })

  it("returns null stage info when stage is missing", () => {
    const view = deriveJobProgressView({
      status: PlatformJobStatus.RUNNING
    })
    expect(view.stage).toBeNull()
    expect(view.stageLabel).toBeNull()
  })
})
