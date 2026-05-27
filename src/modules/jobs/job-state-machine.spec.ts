import {
  applyPlatformJobTransition,
  assertPlatformJobTransition,
  canTransitionPlatformJobStatus,
  isTerminalPlatformJobStatus,
  PlatformJobStateTransitionError,
  PlatformJobStatus
} from "./job-state-machine"

describe("PlatformJob state machine", () => {
  describe("canTransitionPlatformJobStatus", () => {
    it("allows QUEUED -> RUNNING and RUNNING -> COMPLETED", () => {
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.QUEUED,
          PlatformJobStatus.RUNNING
        )
      ).toBe(true)
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.RUNNING,
          PlatformJobStatus.COMPLETED
        )
      ).toBe(true)
    })

    it("allows QUEUED -> CANCELLED directly", () => {
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.QUEUED,
          PlatformJobStatus.CANCELLED
        )
      ).toBe(true)
    })

    it("requires RUNNING -> CANCELLING -> CANCELLED for in-flight cancel", () => {
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.RUNNING,
          PlatformJobStatus.CANCELLING
        )
      ).toBe(true)
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.CANCELLING,
          PlatformJobStatus.CANCELLED
        )
      ).toBe(true)
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.RUNNING,
          PlatformJobStatus.CANCELLED
        )
      ).toBe(false)
    })

    it("blocks any transition out of a terminal status", () => {
      for (const terminal of [
        PlatformJobStatus.COMPLETED,
        PlatformJobStatus.FAILED,
        PlatformJobStatus.CANCELLED
      ]) {
        for (const target of [
          PlatformJobStatus.RUNNING,
          PlatformJobStatus.QUEUED,
          PlatformJobStatus.CANCELLING
        ]) {
          expect(canTransitionPlatformJobStatus(terminal, target)).toBe(false)
        }
      }
    })

    it("treats equal statuses as not a transition", () => {
      expect(
        canTransitionPlatformJobStatus(
          PlatformJobStatus.RUNNING,
          PlatformJobStatus.RUNNING
        )
      ).toBe(false)
    })
  })

  describe("applyPlatformJobTransition", () => {
    it("returns 'applied' for legal transitions", () => {
      const result = applyPlatformJobTransition(
        PlatformJobStatus.RUNNING,
        PlatformJobStatus.COMPLETED
      )
      expect(result).toEqual({
        from: PlatformJobStatus.RUNNING,
        kind: "applied",
        to: PlatformJobStatus.COMPLETED
      })
    })

    it("returns 'noop' for non-terminal equal status", () => {
      const result = applyPlatformJobTransition(
        PlatformJobStatus.RUNNING,
        PlatformJobStatus.RUNNING
      )
      expect(result).toEqual({
        kind: "noop",
        status: PlatformJobStatus.RUNNING
      })
    })

    it("returns 'ignored_duplicate_terminal' for terminal-to-same-terminal", () => {
      const result = applyPlatformJobTransition(
        PlatformJobStatus.COMPLETED,
        PlatformJobStatus.COMPLETED
      )
      expect(result).toEqual({
        kind: "ignored_duplicate_terminal",
        status: PlatformJobStatus.COMPLETED
      })
    })

    it("throws for terminal-to-running attempts with stable code", () => {
      try {
        applyPlatformJobTransition(
          PlatformJobStatus.COMPLETED,
          PlatformJobStatus.RUNNING
        )
        throw new Error("should not reach here")
      } catch (error) {
        expect(error).toBeInstanceOf(PlatformJobStateTransitionError)
        if (error instanceof PlatformJobStateTransitionError) {
          expect(error.code).toBe("JOB_TERMINAL")
          expect(error.from).toBe(PlatformJobStatus.COMPLETED)
          expect(error.to).toBe(PlatformJobStatus.RUNNING)
        }
      }
    })

    it("throws JOB_STATE_CONFLICT for non-terminal illegal transitions", () => {
      try {
        applyPlatformJobTransition(
          PlatformJobStatus.QUEUED,
          PlatformJobStatus.COMPLETED
        )
        throw new Error("should not reach here")
      } catch (error) {
        expect(error).toBeInstanceOf(PlatformJobStateTransitionError)
        if (error instanceof PlatformJobStateTransitionError) {
          expect(error.code).toBe("JOB_STATE_CONFLICT")
        }
      }
    })
  })

  it("assertPlatformJobTransition is no-op for equal statuses", () => {
    expect(() =>
      assertPlatformJobTransition(
        PlatformJobStatus.RUNNING,
        PlatformJobStatus.RUNNING
      )
    ).not.toThrow()
  })

  it("isTerminalPlatformJobStatus matches the spec", () => {
    expect(isTerminalPlatformJobStatus(PlatformJobStatus.COMPLETED)).toBe(true)
    expect(isTerminalPlatformJobStatus(PlatformJobStatus.FAILED)).toBe(true)
    expect(isTerminalPlatformJobStatus(PlatformJobStatus.CANCELLED)).toBe(true)
    expect(isTerminalPlatformJobStatus(PlatformJobStatus.RUNNING)).toBe(false)
    expect(isTerminalPlatformJobStatus(PlatformJobStatus.CANCELLING)).toBe(
      false
    )
  })
})
