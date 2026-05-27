/**
 * PlatformJob state machine (PRD §8.2).
 *
 * Allowed transitions:
 *
 *   QUEUED -> RUNNING -> COMPLETED
 *   QUEUED -> CANCELLED
 *   RUNNING -> CANCELLING -> CANCELLED
 *   QUEUED|RUNNING -> FAILED
 *
 * Terminal states (COMPLETED/FAILED/CANCELLED) are sticky: a duplicate event
 * with the same terminal status is treated as idempotent no-op; any other
 * transition out of a terminal state is forbidden.
 */
export enum PlatformJobStatus {
  QUEUED = "QUEUED",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
  CANCELLED = "CANCELLED",
  CANCELLING = "CANCELLING"
}

export const TERMINAL_PLATFORM_JOB_STATUSES: ReadonlySet<PlatformJobStatus> =
  new Set([
    PlatformJobStatus.COMPLETED,
    PlatformJobStatus.FAILED,
    PlatformJobStatus.CANCELLED
  ])

const ALLOWED_TRANSITIONS: Readonly<
  Record<PlatformJobStatus, ReadonlySet<PlatformJobStatus>>
> = Object.freeze({
  [PlatformJobStatus.QUEUED]: new Set([
    PlatformJobStatus.RUNNING,
    PlatformJobStatus.CANCELLED,
    PlatformJobStatus.FAILED
  ]),
  [PlatformJobStatus.RUNNING]: new Set([
    PlatformJobStatus.COMPLETED,
    PlatformJobStatus.FAILED,
    PlatformJobStatus.CANCELLING
  ]),
  [PlatformJobStatus.CANCELLING]: new Set([
    PlatformJobStatus.CANCELLED,
    PlatformJobStatus.FAILED
  ]),
  [PlatformJobStatus.COMPLETED]: new Set<PlatformJobStatus>(),
  [PlatformJobStatus.FAILED]: new Set<PlatformJobStatus>(),
  [PlatformJobStatus.CANCELLED]: new Set<PlatformJobStatus>()
})

export class PlatformJobStateTransitionError extends Error {
  readonly code: "JOB_STATE_CONFLICT" | "JOB_TERMINAL"
  readonly from: PlatformJobStatus
  readonly to: PlatformJobStatus

  constructor(from: PlatformJobStatus, to: PlatformJobStatus) {
    const terminal = TERMINAL_PLATFORM_JOB_STATUSES.has(from)
    super(
      terminal
        ? `PlatformJob is in terminal status ${from} and cannot transition to ${to}`
        : `PlatformJob transition ${from} -> ${to} is not allowed`
    )
    this.name = "PlatformJobStateTransitionError"
    this.code = terminal ? "JOB_TERMINAL" : "JOB_STATE_CONFLICT"
    this.from = from
    this.to = to
  }
}

export function isTerminalPlatformJobStatus(
  status: PlatformJobStatus
): boolean {
  return TERMINAL_PLATFORM_JOB_STATUSES.has(status)
}

/**
 * Returns true when the transition is structurally allowed by the state
 * machine. Equal-status transitions (e.g., RUNNING -> RUNNING) are treated as
 * no-op and considered allowed by callers, but this helper returns false for
 * them so callers can decide whether to apply (idempotent terminal) or skip
 * the update.
 */
export function canTransitionPlatformJobStatus(
  from: PlatformJobStatus,
  to: PlatformJobStatus
): boolean {
  if (from === to) return false
  return ALLOWED_TRANSITIONS[from].has(to)
}

export type ApplyPlatformJobTransitionResult =
  | { kind: "applied"; from: PlatformJobStatus; to: PlatformJobStatus }
  | { kind: "noop"; status: PlatformJobStatus }
  | { kind: "ignored_duplicate_terminal"; status: PlatformJobStatus }

/**
 * Decides how to react to an incoming status:
 *   - same status while non-terminal -> noop (caller may still append a
 *     JobEvent for stage/progress changes);
 *   - same status while terminal -> ignored_duplicate_terminal (idempotent);
 *   - allowed transition -> applied;
 *   - any other -> throws PlatformJobStateTransitionError.
 *
 * This helper purposefully treats duplicate terminal events as idempotent so
 * the internal status bridge can safely retry without producing conflicts.
 */
export function applyPlatformJobTransition(
  from: PlatformJobStatus,
  to: PlatformJobStatus
): ApplyPlatformJobTransitionResult {
  if (from === to) {
    if (TERMINAL_PLATFORM_JOB_STATUSES.has(from)) {
      return { kind: "ignored_duplicate_terminal", status: from }
    }
    return { kind: "noop", status: from }
  }
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new PlatformJobStateTransitionError(from, to)
  }
  return { from, kind: "applied", to }
}

export function assertPlatformJobTransition(
  from: PlatformJobStatus,
  to: PlatformJobStatus
): void {
  if (from === to) return
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new PlatformJobStateTransitionError(from, to)
  }
}
