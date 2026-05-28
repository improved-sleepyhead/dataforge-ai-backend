import { redactAuditMetadata } from "./audit-redaction"

describe("redactAuditMetadata", () => {
  it("returns null for null/undefined input", () => {
    expect(redactAuditMetadata(null)).toBeNull()
    expect(redactAuditMetadata(undefined)).toBeNull()
  })

  it("drops forbidden top-level keys (raw PII / signatures)", () => {
    const input = {
      datasetId: "dataset_1",
      rawText: "leak",
      ssn: "123-45-6789",
      authorization: "Bearer secret",
      serviceSignature: "deadbeef",
      "x-dataforge-signature": "deadbeef",
      password: "swordfish",
      jwt: "eyJhbGciOi..."
    }
    expect(redactAuditMetadata(input)).toEqual({ datasetId: "dataset_1" })
  })

  it("recursively drops forbidden keys in nested objects and arrays", () => {
    const input = {
      summary: {
        rows: [
          { id: "row_1", rawText: "secret 1" },
          { id: "row_2", ocrText: "secret 2" }
        ],
        nested: { rawJsonl: "secret" }
      }
    }
    expect(redactAuditMetadata(input)).toEqual({
      summary: { rows: [{ id: "row_1" }, { id: "row_2" }], nested: {} }
    })
  })

  it("redacts URL strings with query (signed URL leak shape)", () => {
    const input = {
      url: "https://bucket.s3.amazonaws.com/path/object?X-Amz-Signature=deadbeef"
    }
    expect(redactAuditMetadata(input)).toEqual({ url: "[redacted-url]" })
  })

  it("redacts emails and long hex tokens", () => {
    const input = {
      email: "user@example.com",
      token: "a".repeat(64) // 64 hex chars
    }
    const out = redactAuditMetadata(input) as Record<string, string>
    expect(out.email).toBe("[redacted-email]")
    expect(out.token).toBe("[redacted-token]")
  })

  it("clamps very long string values to keep audit rows bounded", () => {
    const input = { note: "x".repeat(2000) }
    const out = redactAuditMetadata(input) as Record<string, string>
    expect(out.note.length).toBeLessThanOrEqual(1024)
    expect(out.note.endsWith("...")).toBe(true)
  })

  it("clamps very long arrays", () => {
    const input = { items: Array.from({ length: 200 }, (_, i) => i) }
    const out = redactAuditMetadata(input) as Record<string, number[]>
    expect(out.items.length).toBeLessThanOrEqual(64)
  })
})
