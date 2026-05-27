import { ReportSummaryCacheService } from "./report-summary-cache.service"

describe("ReportSummaryCacheService", () => {
  const service = new ReportSummaryCacheService()

  it("returns the metadata.summary as-is for immutable artifacts", () => {
    const envelope = service.pickSummary({
      id: "art_1",
      isImmutable: true,
      metadata: {
        summary: { blockerCount: 0, datasetScore: 0.91, readiness: "READY" }
      },
      sha256: "deadbeef"
    })
    expect(envelope.summary).toEqual({
      blockerCount: 0,
      datasetScore: 0.91,
      readiness: "READY"
    })
    expect(envelope.sourceArtifactId).toBe("art_1")
    expect(envelope.sourceArtifactSha256).toBe("deadbeef")
  })

  it("returns null summary for mutable artifacts (PRD §11.2 immutability rule)", () => {
    const envelope = service.pickSummary({
      id: "art_mut",
      isImmutable: false,
      metadata: { summary: { datasetScore: 0.5 } },
      sha256: "facade"
    })
    expect(envelope.summary).toBeNull()
    expect(envelope.sourceArtifactSha256).toBe("facade")
  })

  it("redacts known unsafe keys from the summary", () => {
    const envelope = service.pickSummary({
      id: "art_2",
      isImmutable: true,
      metadata: {
        summary: {
          datasetScore: 0.7,
          rawText: "leaked",
          ssn: "123-45-6789",
          breakdown: {
            duplicates: 12,
            personalEmail: "user@example.com"
          },
          examples: [
            { objectId: "row_1", rawText: "leaked", score: 0.9 },
            { nested: { phoneNumber: "+1 555 0100", reason: "safe" } }
          ]
        }
      },
      sha256: "abc"
    })
    expect(envelope.summary).toEqual({
      breakdown: { duplicates: 12 },
      datasetScore: 0.7,
      examples: [
        { objectId: "row_1", score: 0.9 },
        { nested: { reason: "safe" } }
      ]
    })
  })

  it("returns null summary when metadata.summary is missing or wrong type", () => {
    expect(
      service.pickSummary({
        id: "art_3",
        isImmutable: true,
        metadata: null,
        sha256: null
      }).summary
    ).toBeNull()
    expect(
      service.pickSummary({
        id: "art_4",
        isImmutable: true,
        metadata: { summary: "scalar" },
        sha256: null
      }).summary
    ).toBeNull()
    expect(
      service.pickSummary({
        id: "art_5",
        isImmutable: true,
        metadata: { summary: ["array"] as unknown as Record<string, unknown> },
        sha256: null
      }).summary
    ).toBeNull()
  })

  it("always echoes sourceArtifactId and sha256", () => {
    const envelope = service.pickSummary({
      id: "art_6",
      isImmutable: true,
      metadata: null,
      sha256: "hash_xyz"
    })
    expect(envelope.sourceArtifactId).toBe("art_6")
    expect(envelope.sourceArtifactSha256).toBe("hash_xyz")
  })
})
