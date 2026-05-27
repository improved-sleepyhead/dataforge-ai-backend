import {
  ActionPlanStateTransitionError,
  ActionPlanStatus,
  assertActionPlanTransition,
  canTransitionActionPlanStatus,
  isTerminalActionPlanStatus
} from "./action-plan-state-machine"

describe("ActionPlan state machine", () => {
  it("DRAFT can move to REQUIRES_APPROVAL or APPROVED", () => {
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.DRAFT,
        ActionPlanStatus.REQUIRES_APPROVAL
      )
    ).toBe(true)
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.DRAFT,
        ActionPlanStatus.APPROVED
      )
    ).toBe(true)
  })

  it("DRAFT can be SUPERSEDED by a new preview", () => {
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.DRAFT,
        ActionPlanStatus.SUPERSEDED
      )
    ).toBe(true)
  })

  it("REQUIRES_APPROVAL cannot execute directly to RUNNING", () => {
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.REQUIRES_APPROVAL,
        ActionPlanStatus.RUNNING
      )
    ).toBe(false)
  })

  it("APPROVED can move to RUNNING but not back to DRAFT", () => {
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.APPROVED,
        ActionPlanStatus.RUNNING
      )
    ).toBe(true)
    expect(
      canTransitionActionPlanStatus(
        ActionPlanStatus.APPROVED,
        ActionPlanStatus.DRAFT
      )
    ).toBe(false)
  })

  it("RUNNING can finalize as MATERIALIZED/FAILED/CANCELLED", () => {
    for (const target of [
      ActionPlanStatus.MATERIALIZED,
      ActionPlanStatus.FAILED,
      ActionPlanStatus.CANCELLED
    ]) {
      expect(
        canTransitionActionPlanStatus(ActionPlanStatus.RUNNING, target)
      ).toBe(true)
    }
  })

  it("terminal statuses are sticky", () => {
    for (const terminal of [
      ActionPlanStatus.MATERIALIZED,
      ActionPlanStatus.REJECTED,
      ActionPlanStatus.FAILED,
      ActionPlanStatus.CANCELLED,
      ActionPlanStatus.SUPERSEDED
    ]) {
      for (const target of [ActionPlanStatus.RUNNING, ActionPlanStatus.DRAFT]) {
        expect(canTransitionActionPlanStatus(terminal, target)).toBe(false)
      }
    }
  })

  it("assertActionPlanTransition throws with stable code", () => {
    try {
      assertActionPlanTransition(
        ActionPlanStatus.MATERIALIZED,
        ActionPlanStatus.RUNNING
      )
      throw new Error("expected throw")
    } catch (error) {
      expect(error).toBeInstanceOf(ActionPlanStateTransitionError)
      if (error instanceof ActionPlanStateTransitionError) {
        expect(error.code).toBe("ACTION_PLAN_TERMINAL")
      }
    }
  })

  it("isTerminalActionPlanStatus matches the spec", () => {
    expect(isTerminalActionPlanStatus(ActionPlanStatus.DRAFT)).toBe(false)
    expect(isTerminalActionPlanStatus(ActionPlanStatus.MATERIALIZED)).toBe(true)
    expect(isTerminalActionPlanStatus(ActionPlanStatus.SUPERSEDED)).toBe(true)
  })
})
