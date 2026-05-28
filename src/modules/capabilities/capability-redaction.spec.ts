import { redactCapabilities } from "./capability-redaction"

describe("redactCapabilities", () => {
  it("returns empty object for null/undefined input", () => {
    expect(redactCapabilities(null)).toEqual({})
    expect(redactCapabilities(undefined)).toEqual({})
  })

  it("drops forbidden top-level keys", () => {
    expect(
      redactCapabilities({
        capabilities: { tabular: "implemented" },
        debug: "trace info",
        secret: "t",
        authorization: "Bearer t",
        internalEndpoint: "http://internal/x"
      })
    ).toEqual({ capabilities: { tabular: "implemented" } })
  })

  it("recursively drops forbidden keys in nested objects and arrays", () => {
    const out = redactCapabilities({
      modalities: [
        { id: "tabular", debug: "x" },
        { id: "text", secretToken: "y" }
      ]
    })
    expect(out).toEqual({
      modalities: [{ id: "tabular" }, { id: "text" }]
    })
  })

  it("redacts URL strings with query and emails", () => {
    const out = redactCapabilities({
      contact: "user@example.com",
      portalUrl: "https://example.com/portal?session=abc"
    }) as Record<string, string>
    expect(out.contact).toBe("[redacted-email]")
    expect(out.portalUrl).toBe("[redacted-url]")
  })

  it("clamps long string values", () => {
    const out = redactCapabilities({ note: "x".repeat(5000) }) as Record<
      string,
      string
    >
    expect(out.note.length).toBeLessThanOrEqual(4096)
    expect(out.note.endsWith("...")).toBe(true)
  })

  it("clamps very long arrays", () => {
    const out = redactCapabilities({
      items: Array.from({ length: 1000 }, (_, i) => i)
    }) as Record<string, number[]>
    expect(out.items.length).toBeLessThanOrEqual(256)
  })
})
