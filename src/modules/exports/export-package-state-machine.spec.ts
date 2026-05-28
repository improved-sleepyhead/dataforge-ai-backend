import {
  assertExportPackageTransition,
  canTransitionExportPackageStatus,
  ExportPackageStateTransitionError,
  ExportPackageStatus,
  isTerminalExportPackageStatus
} from "./export-package-state-machine"

describe("ExportPackage state machine (PRD §3.9 / §4.3)", () => {
  it("allows CREATED -> PENDING/READY/FAILED/BLOCKED", () => {
    for (const target of [
      ExportPackageStatus.PENDING,
      ExportPackageStatus.READY,
      ExportPackageStatus.FAILED,
      ExportPackageStatus.BLOCKED
    ]) {
      expect(
        canTransitionExportPackageStatus(ExportPackageStatus.CREATED, target)
      ).toBe(true)
    }
  })

  it("PENDING transitions to READY/FAILED only", () => {
    expect(
      canTransitionExportPackageStatus(
        ExportPackageStatus.PENDING,
        ExportPackageStatus.READY
      )
    ).toBe(true)
    expect(
      canTransitionExportPackageStatus(
        ExportPackageStatus.PENDING,
        ExportPackageStatus.FAILED
      )
    ).toBe(true)
    expect(
      canTransitionExportPackageStatus(
        ExportPackageStatus.PENDING,
        ExportPackageStatus.BLOCKED
      )
    ).toBe(false)
  })

  it("rejects all transitions out of terminal statuses", () => {
    for (const terminal of [
      ExportPackageStatus.READY,
      ExportPackageStatus.FAILED,
      ExportPackageStatus.BLOCKED
    ]) {
      expect(isTerminalExportPackageStatus(terminal)).toBe(true)
      for (const target of [
        ExportPackageStatus.CREATED,
        ExportPackageStatus.PENDING,
        ExportPackageStatus.READY,
        ExportPackageStatus.FAILED,
        ExportPackageStatus.BLOCKED
      ]) {
        if (terminal === target) continue
        expect(canTransitionExportPackageStatus(terminal, target)).toBe(false)
      }
    }
  })

  it("assertExportPackageTransition exposes stable codes", () => {
    let captured: ExportPackageStateTransitionError | undefined
    try {
      assertExportPackageTransition(
        ExportPackageStatus.READY,
        ExportPackageStatus.PENDING
      )
    } catch (error) {
      captured = error as ExportPackageStateTransitionError
    }
    expect(captured).toBeInstanceOf(ExportPackageStateTransitionError)
    expect(captured?.code).toBe("EXPORT_PACKAGE_TERMINAL")

    let captured2: ExportPackageStateTransitionError | undefined
    try {
      assertExportPackageTransition(
        ExportPackageStatus.PENDING,
        ExportPackageStatus.BLOCKED
      )
    } catch (error) {
      captured2 = error as ExportPackageStateTransitionError
    }
    expect(captured2?.code).toBe("EXPORT_PACKAGE_STATE_CONFLICT")
  })

  it("same-state transition is idempotent (no-op)", () => {
    expect(() =>
      assertExportPackageTransition(
        ExportPackageStatus.PENDING,
        ExportPackageStatus.PENDING
      )
    ).not.toThrow()
  })
})
