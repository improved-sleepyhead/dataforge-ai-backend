/**
 * ExportPackageRecord lifecycle (PRD §3.9 / §4.3).
 *
 *   CREATED -> PENDING -> READY
 *   CREATED -> BLOCKED
 *   CREATED -> FAILED
 *   PENDING -> READY
 *   PENDING -> FAILED
 *
 * Terminal: READY, FAILED, BLOCKED.
 *
 * BLOCKED is reachable directly from CREATED if export eligibility was
 * accepted at registration time but later artifact validation rejects the
 * package (e.g., missing required artifacts). FAILED captures Python
 * compute failures during export materialisation.
 */
export enum ExportPackageStatus {
  CREATED = "CREATED",
  PENDING = "PENDING",
  READY = "READY",
  FAILED = "FAILED",
  BLOCKED = "BLOCKED"
}

export const TERMINAL_EXPORT_PACKAGE_STATUSES: ReadonlySet<ExportPackageStatus> =
  new Set([
    ExportPackageStatus.READY,
    ExportPackageStatus.FAILED,
    ExportPackageStatus.BLOCKED
  ])

const ALLOWED_TRANSITIONS: Readonly<
  Record<ExportPackageStatus, ReadonlySet<ExportPackageStatus>>
> = Object.freeze({
  [ExportPackageStatus.CREATED]: new Set([
    ExportPackageStatus.PENDING,
    ExportPackageStatus.READY,
    ExportPackageStatus.FAILED,
    ExportPackageStatus.BLOCKED
  ]),
  [ExportPackageStatus.PENDING]: new Set([
    ExportPackageStatus.READY,
    ExportPackageStatus.FAILED
  ]),
  [ExportPackageStatus.READY]: new Set<ExportPackageStatus>(),
  [ExportPackageStatus.FAILED]: new Set<ExportPackageStatus>(),
  [ExportPackageStatus.BLOCKED]: new Set<ExportPackageStatus>()
})

export type ExportPackageStateErrorCode =
  | "EXPORT_PACKAGE_TERMINAL"
  | "EXPORT_PACKAGE_STATE_CONFLICT"

export class ExportPackageStateTransitionError extends Error {
  readonly code: ExportPackageStateErrorCode
  readonly from: ExportPackageStatus
  readonly to: ExportPackageStatus

  constructor(from: ExportPackageStatus, to: ExportPackageStatus) {
    const terminal = TERMINAL_EXPORT_PACKAGE_STATUSES.has(from)
    super(
      terminal
        ? `ExportPackage is in terminal status ${from} and cannot transition to ${to}`
        : `ExportPackage transition ${from} -> ${to} is not allowed`
    )
    this.name = "ExportPackageStateTransitionError"
    this.code = terminal
      ? "EXPORT_PACKAGE_TERMINAL"
      : "EXPORT_PACKAGE_STATE_CONFLICT"
    this.from = from
    this.to = to
  }
}

export function isTerminalExportPackageStatus(
  status: ExportPackageStatus
): boolean {
  return TERMINAL_EXPORT_PACKAGE_STATUSES.has(status)
}

export function canTransitionExportPackageStatus(
  from: ExportPackageStatus,
  to: ExportPackageStatus
): boolean {
  if (from === to) return false
  return ALLOWED_TRANSITIONS[from].has(to)
}

export function assertExportPackageTransition(
  from: ExportPackageStatus,
  to: ExportPackageStatus
): void {
  if (from === to) return
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new ExportPackageStateTransitionError(from, to)
  }
}
