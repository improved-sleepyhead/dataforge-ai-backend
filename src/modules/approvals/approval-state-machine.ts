/**
 * Approval state machine (PRD §8.4).
 *
 * Allowed transitions:
 *
 *   PENDING -> APPROVED
 *   PENDING -> REJECTED
 *   PENDING -> CANCELLED
 *   PENDING -> EXPIRED
 *
 * Terminal: APPROVED, REJECTED, CANCELLED, EXPIRED.
 *
 * Rules:
 *   - Only one final decision per ApprovalRequest in MVP.
 *   - Rejection requires a reason.
 *   - Approval is tied to a specific (configHash, policyVersion) and a
 *     change to either invalidates the previous approval through the
 *     ActionPlanRecord supersede flow.
 */
export enum ApprovalStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  CANCELLED = "CANCELLED",
  EXPIRED = "EXPIRED"
}

export const TERMINAL_APPROVAL_STATUSES: ReadonlySet<ApprovalStatus> = new Set([
  ApprovalStatus.APPROVED,
  ApprovalStatus.REJECTED,
  ApprovalStatus.CANCELLED,
  ApprovalStatus.EXPIRED
])

const ALLOWED_TRANSITIONS: Readonly<
  Record<ApprovalStatus, ReadonlySet<ApprovalStatus>>
> = Object.freeze({
  [ApprovalStatus.PENDING]: new Set([
    ApprovalStatus.APPROVED,
    ApprovalStatus.REJECTED,
    ApprovalStatus.CANCELLED,
    ApprovalStatus.EXPIRED
  ]),
  [ApprovalStatus.APPROVED]: new Set<ApprovalStatus>(),
  [ApprovalStatus.REJECTED]: new Set<ApprovalStatus>(),
  [ApprovalStatus.CANCELLED]: new Set<ApprovalStatus>(),
  [ApprovalStatus.EXPIRED]: new Set<ApprovalStatus>()
})

/** Stable error codes returned to API callers when an invalid transition is attempted. */
export type ApprovalStateErrorCode =
  | "APPROVAL_REQUEST_TERMINAL"
  | "APPROVAL_REQUEST_STATE_CONFLICT"

export class ApprovalStateTransitionError extends Error {
  readonly code: ApprovalStateErrorCode
  readonly from: ApprovalStatus
  readonly to: ApprovalStatus

  constructor(from: ApprovalStatus, to: ApprovalStatus) {
    const terminal = TERMINAL_APPROVAL_STATUSES.has(from)
    super(
      terminal
        ? `ApprovalRequest is in terminal status ${from} and cannot transition to ${to}`
        : `ApprovalRequest transition ${from} -> ${to} is not allowed`
    )
    this.name = "ApprovalStateTransitionError"
    this.code = terminal
      ? "APPROVAL_REQUEST_TERMINAL"
      : "APPROVAL_REQUEST_STATE_CONFLICT"
    this.from = from
    this.to = to
  }
}

export function isTerminalApprovalStatus(status: ApprovalStatus): boolean {
  return TERMINAL_APPROVAL_STATUSES.has(status)
}

export function canTransitionApprovalStatus(
  from: ApprovalStatus,
  to: ApprovalStatus
): boolean {
  if (from === to) return false
  return ALLOWED_TRANSITIONS[from].has(to)
}

export function assertApprovalTransition(
  from: ApprovalStatus,
  to: ApprovalStatus
): void {
  if (from === to) return
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new ApprovalStateTransitionError(from, to)
  }
}

/** Subset of ApprovalStatus values that represent a final user decision (vs. system cancellation). */
export const USER_DECISION_STATUSES: ReadonlySet<ApprovalStatus> = new Set([
  ApprovalStatus.APPROVED,
  ApprovalStatus.REJECTED
])
