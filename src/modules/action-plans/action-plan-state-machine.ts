/**
 * ActionPlan state machine (PRD §8.3).
 *
 * Allowed transitions:
 *
 *   DRAFT -> REQUIRES_APPROVAL
 *   DRAFT -> APPROVED                 (when no approval is required)
 *   DRAFT -> SUPERSEDED               (a new preview replaces it)
 *   DRAFT -> CANCELLED
 *   REQUIRES_APPROVAL -> APPROVED
 *   REQUIRES_APPROVAL -> REJECTED
 *   REQUIRES_APPROVAL -> CANCELLED
 *   REQUIRES_APPROVAL -> SUPERSEDED   (new preview overrides while waiting)
 *   APPROVED -> RUNNING
 *   APPROVED -> CANCELLED
 *   APPROVED -> SUPERSEDED
 *   RUNNING -> MATERIALIZED
 *   RUNNING -> FAILED
 *   RUNNING -> CANCELLED
 *
 * Terminal: MATERIALIZED, REJECTED, FAILED, CANCELLED, SUPERSEDED.
 */
export enum ActionPlanStatus {
  DRAFT = "DRAFT",
  REQUIRES_APPROVAL = "REQUIRES_APPROVAL",
  APPROVED = "APPROVED",
  RUNNING = "RUNNING",
  MATERIALIZED = "MATERIALIZED",
  REJECTED = "REJECTED",
  FAILED = "FAILED",
  CANCELLED = "CANCELLED",
  SUPERSEDED = "SUPERSEDED"
}

export const TERMINAL_ACTION_PLAN_STATUSES: ReadonlySet<ActionPlanStatus> =
  new Set([
    ActionPlanStatus.MATERIALIZED,
    ActionPlanStatus.REJECTED,
    ActionPlanStatus.FAILED,
    ActionPlanStatus.CANCELLED,
    ActionPlanStatus.SUPERSEDED
  ])

const ALLOWED_TRANSITIONS: Readonly<
  Record<ActionPlanStatus, ReadonlySet<ActionPlanStatus>>
> = Object.freeze({
  [ActionPlanStatus.DRAFT]: new Set([
    ActionPlanStatus.REQUIRES_APPROVAL,
    ActionPlanStatus.APPROVED,
    ActionPlanStatus.SUPERSEDED,
    ActionPlanStatus.CANCELLED
  ]),
  [ActionPlanStatus.REQUIRES_APPROVAL]: new Set([
    ActionPlanStatus.APPROVED,
    ActionPlanStatus.REJECTED,
    ActionPlanStatus.SUPERSEDED,
    ActionPlanStatus.CANCELLED
  ]),
  [ActionPlanStatus.APPROVED]: new Set([
    ActionPlanStatus.RUNNING,
    ActionPlanStatus.SUPERSEDED,
    ActionPlanStatus.CANCELLED
  ]),
  [ActionPlanStatus.RUNNING]: new Set([
    ActionPlanStatus.MATERIALIZED,
    ActionPlanStatus.FAILED,
    ActionPlanStatus.CANCELLED
  ]),
  [ActionPlanStatus.MATERIALIZED]: new Set<ActionPlanStatus>(),
  [ActionPlanStatus.REJECTED]: new Set<ActionPlanStatus>(),
  [ActionPlanStatus.FAILED]: new Set<ActionPlanStatus>(),
  [ActionPlanStatus.CANCELLED]: new Set<ActionPlanStatus>(),
  [ActionPlanStatus.SUPERSEDED]: new Set<ActionPlanStatus>()
})

export class ActionPlanStateTransitionError extends Error {
  readonly code: "ACTION_PLAN_STATE_CONFLICT" | "ACTION_PLAN_TERMINAL"
  readonly from: ActionPlanStatus
  readonly to: ActionPlanStatus

  constructor(from: ActionPlanStatus, to: ActionPlanStatus) {
    const terminal = TERMINAL_ACTION_PLAN_STATUSES.has(from)
    super(
      terminal
        ? `ActionPlan is in terminal status ${from} and cannot transition to ${to}`
        : `ActionPlan transition ${from} -> ${to} is not allowed`
    )
    this.name = "ActionPlanStateTransitionError"
    this.code = terminal ? "ACTION_PLAN_TERMINAL" : "ACTION_PLAN_STATE_CONFLICT"
    this.from = from
    this.to = to
  }
}

export function isTerminalActionPlanStatus(status: ActionPlanStatus): boolean {
  return TERMINAL_ACTION_PLAN_STATUSES.has(status)
}

export function canTransitionActionPlanStatus(
  from: ActionPlanStatus,
  to: ActionPlanStatus
): boolean {
  if (from === to) return false
  return ALLOWED_TRANSITIONS[from].has(to)
}

export function assertActionPlanTransition(
  from: ActionPlanStatus,
  to: ActionPlanStatus
): void {
  if (from === to) return
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new ActionPlanStateTransitionError(from, to)
  }
}
