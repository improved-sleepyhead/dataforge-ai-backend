export enum DatasetVersionState {
  RAW = "RAW",
  PROFILED = "PROFILED",
  CANDIDATE = "CANDIDATE",
  VALIDATING = "VALIDATING",
  VALIDATION_FAILED = "VALIDATION_FAILED",
  REVIEW_REQUIRED = "REVIEW_REQUIRED",
  APPROVED = "APPROVED",
  TRAINING_READY = "TRAINING_READY",
  EXPORTED = "EXPORTED",
  REJECTED = "REJECTED",
  SUPERSEDED = "SUPERSEDED",
  FAILED = "FAILED",
  ARCHIVED = "ARCHIVED"
}

const explicitTransitions: Record<
  DatasetVersionState,
  readonly DatasetVersionState[]
> = {
  [DatasetVersionState.RAW]: [DatasetVersionState.PROFILED],
  [DatasetVersionState.PROFILED]: [DatasetVersionState.CANDIDATE],
  [DatasetVersionState.CANDIDATE]: [
    DatasetVersionState.VALIDATING,
    DatasetVersionState.REVIEW_REQUIRED
  ],
  [DatasetVersionState.VALIDATING]: [
    DatasetVersionState.VALIDATION_FAILED,
    DatasetVersionState.REVIEW_REQUIRED
  ],
  [DatasetVersionState.VALIDATION_FAILED]: [],
  [DatasetVersionState.REVIEW_REQUIRED]: [DatasetVersionState.APPROVED],
  [DatasetVersionState.APPROVED]: [DatasetVersionState.TRAINING_READY],
  [DatasetVersionState.TRAINING_READY]: [DatasetVersionState.EXPORTED],
  [DatasetVersionState.EXPORTED]: [DatasetVersionState.ARCHIVED],
  [DatasetVersionState.REJECTED]: [DatasetVersionState.ARCHIVED],
  [DatasetVersionState.SUPERSEDED]: [DatasetVersionState.ARCHIVED],
  [DatasetVersionState.FAILED]: [DatasetVersionState.ARCHIVED],
  [DatasetVersionState.ARCHIVED]: []
}

const nonTerminalStates = new Set<DatasetVersionState>([
  DatasetVersionState.RAW,
  DatasetVersionState.PROFILED,
  DatasetVersionState.CANDIDATE,
  DatasetVersionState.VALIDATING,
  DatasetVersionState.VALIDATION_FAILED,
  DatasetVersionState.REVIEW_REQUIRED,
  DatasetVersionState.APPROVED,
  DatasetVersionState.TRAINING_READY
])

const nonTerminalSideTransitions = new Set<DatasetVersionState>([
  DatasetVersionState.REJECTED,
  DatasetVersionState.SUPERSEDED,
  DatasetVersionState.FAILED
])

export class DatasetVersionStateTransitionError extends Error {
  readonly code = "DATASET_VERSION_STATE_CONFLICT"
  readonly from: DatasetVersionState
  readonly to: DatasetVersionState

  constructor(from: DatasetVersionState, to: DatasetVersionState) {
    super(`DatasetVersion transition ${from} -> ${to} is not allowed`)
    this.name = "DatasetVersionStateTransitionError"
    this.from = from
    this.to = to
  }
}

export function canCreateInitialDatasetVersion(
  state: DatasetVersionState
): boolean {
  return state === DatasetVersionState.RAW
}

export function canTransitionDatasetVersionState(
  from: DatasetVersionState,
  to: DatasetVersionState
): boolean {
  if (from === to) return false
  if (nonTerminalStates.has(from) && nonTerminalSideTransitions.has(to)) {
    return true
  }

  return explicitTransitions[from].includes(to)
}

export function assertDatasetVersionTransition(
  from: DatasetVersionState,
  to: DatasetVersionState
): void {
  if (!canTransitionDatasetVersionState(from, to)) {
    throw new DatasetVersionStateTransitionError(from, to)
  }
}
