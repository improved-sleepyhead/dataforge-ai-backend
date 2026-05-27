import {
  ApprovalStateTransitionError,
  ApprovalStatus,
  assertApprovalTransition,
  canTransitionApprovalStatus,
  isTerminalApprovalStatus,
  USER_DECISION_STATUSES
} from "./approval-state-machine"

describe("ApprovalStatus state machine (PRD §8.4)", () => {
  it("allows PENDING -> APPROVED/REJECTED/CANCELLED/EXPIRED", () => {
    for (const target of [
      ApprovalStatus.APPROVED,
      ApprovalStatus.REJECTED,
      ApprovalStatus.CANCELLED,
      ApprovalStatus.EXPIRED
    ]) {
      expect(canTransitionApprovalStatus(ApprovalStatus.PENDING, target)).toBe(
        true
      )
    }
  })

  it("rejects same-state transitions explicitly", () => {
    expect(
      canTransitionApprovalStatus(
        ApprovalStatus.PENDING,
        ApprovalStatus.PENDING
      )
    ).toBe(false)
    // assertApprovalTransition with from===to is a no-op (idempotent), not an error.
    expect(() =>
      assertApprovalTransition(ApprovalStatus.PENDING, ApprovalStatus.PENDING)
    ).not.toThrow()
  })

  it("rejects all transitions out of terminal statuses", () => {
    for (const terminal of [
      ApprovalStatus.APPROVED,
      ApprovalStatus.REJECTED,
      ApprovalStatus.CANCELLED,
      ApprovalStatus.EXPIRED
    ]) {
      expect(isTerminalApprovalStatus(terminal)).toBe(true)
      for (const target of [
        ApprovalStatus.APPROVED,
        ApprovalStatus.REJECTED,
        ApprovalStatus.CANCELLED,
        ApprovalStatus.EXPIRED,
        ApprovalStatus.PENDING
      ]) {
        if (terminal === target) continue
        expect(canTransitionApprovalStatus(terminal, target)).toBe(false)
      }
    }
  })

  it("assertApprovalTransition throws stable error code for terminal source", () => {
    let captured: ApprovalStateTransitionError | undefined
    try {
      assertApprovalTransition(ApprovalStatus.APPROVED, ApprovalStatus.REJECTED)
    } catch (error) {
      captured = error as ApprovalStateTransitionError
    }
    expect(captured).toBeInstanceOf(ApprovalStateTransitionError)
    expect(captured?.code).toBe("APPROVAL_REQUEST_TERMINAL")
    expect(captured?.from).toBe(ApprovalStatus.APPROVED)
    expect(captured?.to).toBe(ApprovalStatus.REJECTED)
  })

  it("assertApprovalTransition throws state-conflict for unknown transition from PENDING", () => {
    // PENDING -> PENDING isn't allowed, but assertApprovalTransition treats
    // it as a no-op since from === to. So verify a forbidden transition that
    // is not same-state: APPROVED -> REJECTED handled above. We craft a
    // synthetic non-terminal -> non-allowed pair below.
    let captured: ApprovalStateTransitionError | undefined
    try {
      // CANCELLED is terminal; we'll force a non-allowed PENDING -> ??? case
      // by mutating expectations: use a deliberately invalid target via
      // string cast. The state-machine rejects unknown values too.
      assertApprovalTransition(
        ApprovalStatus.PENDING,
        "PROCESSING" as ApprovalStatus
      )
    } catch (error) {
      captured = error as ApprovalStateTransitionError
    }
    expect(captured).toBeInstanceOf(ApprovalStateTransitionError)
    expect(captured?.code).toBe("APPROVAL_REQUEST_STATE_CONFLICT")
  })

  it("USER_DECISION_STATUSES covers APPROVED and REJECTED only", () => {
    expect(USER_DECISION_STATUSES.has(ApprovalStatus.APPROVED)).toBe(true)
    expect(USER_DECISION_STATUSES.has(ApprovalStatus.REJECTED)).toBe(true)
    expect(USER_DECISION_STATUSES.has(ApprovalStatus.CANCELLED)).toBe(false)
    expect(USER_DECISION_STATUSES.has(ApprovalStatus.EXPIRED)).toBe(false)
    expect(USER_DECISION_STATUSES.has(ApprovalStatus.PENDING)).toBe(false)
  })
})
