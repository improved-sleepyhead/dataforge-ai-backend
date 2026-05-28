import { redactLogPayload, redactLogValue } from "./log-redaction"

describe("redactLogValue", () => {
  it("replaces signed-URL-shaped strings with [redacted-url]", () => {
    const out = redactLogValue(
      "issued https://bucket.s3.amazonaws.com/path/object?X-Amz-Signature=deadbeef"
    )
    expect(out).toContain("[redacted-url]")
    expect(out).not.toContain("X-Amz-Signature")
  })

  it("replaces emails and long hex tokens", () => {
    expect(redactLogValue("contact: user@example.com for sync")).toContain(
      "[redacted-email]"
    )
    expect(redactLogValue(`hash=${"a".repeat(64)}`)).toContain(
      "[redacted-token]"
    )
  })

  it("clamps long strings", () => {
    const out = redactLogValue("x".repeat(10000))
    expect(out.length).toBeLessThanOrEqual(2048)
    expect(out.endsWith("...")).toBe(true)
  })

  it("returns short strings unchanged", () => {
    expect(redactLogValue("hello")).toBe("hello")
  })
})

describe("redactLogPayload", () => {
  it("returns null for null/undefined", () => {
    expect(redactLogPayload(null)).toBeNull()
    expect(redactLogPayload(undefined)).toBeNull()
  })

  it("drops forbidden top-level keys", () => {
    const out = redactLogPayload({
      jobId: "job_1",
      authorization: "Bearer t",
      serviceSignature: "deadbeef",
      "x-dataforge-signature": "deadbeef",
      password: "swordfish",
      jwt: "eyJhbGciOi...",
      rawText: "leak",
      ssn: "123-45-6789",
      secret: "x"
    })
    expect(out).toEqual({ jobId: "job_1" })
  })

  it("recursively drops forbidden keys in nested objects and arrays", () => {
    const out = redactLogPayload({
      events: [
        { id: "e1", rawCsv: "leak" },
        { id: "e2", rawJsonl: "leak" }
      ],
      stats: { tokens: 5, secret: "x" }
    })
    expect(out).toEqual({
      events: [{ id: "e1" }, { id: "e2" }],
      stats: { tokens: 5 }
    })
  })

  it("redacts string values that look like signed URLs / emails / hex tokens", () => {
    const out = redactLogPayload({
      url: "https://bucket.s3/object?signature=secret",
      email: "user@example.com",
      hash: "a".repeat(64)
    }) as Record<string, string>
    expect(out.url).toBe("[redacted-url]")
    expect(out.email).toBe("[redacted-email]")
    expect(out.hash).toBe("[redacted-token]")
  })

  it("clamps very long arrays to 64 entries", () => {
    const out = redactLogPayload({
      items: Array.from({ length: 1000 }, (_, i) => i)
    }) as Record<string, number[]>
    expect(out.items.length).toBeLessThanOrEqual(64)
  })
})
