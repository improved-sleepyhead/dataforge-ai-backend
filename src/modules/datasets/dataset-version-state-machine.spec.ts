import {
  assertDatasetVersionTransition,
  canCreateInitialDatasetVersion,
  canTransitionDatasetVersionState,
  DatasetVersionState,
  DatasetVersionStateTransitionError
} from "./dataset-version-state-machine"

describe("DatasetVersion state machine", () => {
  it("allows only RAW as the initial DatasetVersion state", () => {
    expect(canCreateInitialDatasetVersion(DatasetVersionState.RAW)).toBe(true)
    expect(canCreateInitialDatasetVersion(DatasetVersionState.PROFILED)).toBe(
      false
    )
  })

  it("allows PRD lifecycle transitions", () => {
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.RAW,
        DatasetVersionState.PROFILED
      )
    ).toBe(true)
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.PROFILED,
        DatasetVersionState.CANDIDATE
      )
    ).toBe(true)
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.APPROVED,
        DatasetVersionState.TRAINING_READY
      )
    ).toBe(true)
  })

  it("rejects forbidden RAW to TRAINING_READY transition", () => {
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.RAW,
        DatasetVersionState.TRAINING_READY
      )
    ).toBe(false)
    expect(() =>
      assertDatasetVersionTransition(
        DatasetVersionState.RAW,
        DatasetVersionState.TRAINING_READY
      )
    ).toThrow(DatasetVersionStateTransitionError)
  })

  it("rejects terminal or invalid promotion transitions", () => {
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.FAILED,
        DatasetVersionState.TRAINING_READY
      )
    ).toBe(false)
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.REJECTED,
        DatasetVersionState.TRAINING_READY
      )
    ).toBe(false)
    expect(
      canTransitionDatasetVersionState(
        DatasetVersionState.PROFILED,
        DatasetVersionState.EXPORTED
      )
    ).toBe(false)
  })
})
