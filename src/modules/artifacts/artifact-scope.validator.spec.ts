import {
  ArtifactScopeError,
  ArtifactScopeValidator
} from "./artifact-scope.validator"

const validator = new ArtifactScopeValidator()

const versionContext = {
  datasetId: "dataset_1",
  datasetVersionId: "dv_1",
  expectedBucket: "dataforgeai-artifacts",
  organizationId: "org_1",
  projectId: "project_1"
}

const versionPrefix =
  "orgs/org_1/projects/project_1/datasets/dataset_1/versions/dv_1"

describe("ArtifactScopeValidator", () => {
  it("accepts an in-scope dataset version artifact ref", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `${versionPrefix}/raw/raw.zip`,
          uri: `s3://dataforgeai-artifacts/${versionPrefix}/raw/raw.zip`
        },
        versionContext
      )
    ).not.toThrow()
  })

  it("rejects a different bucket", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "evil-bucket",
          objectKey: `${versionPrefix}/raw/raw.zip`
        },
        versionContext
      )
    ).toThrow(ArtifactScopeError)
  })

  it("rejects an object key outside the org/project/dataset/version scope", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey:
            "orgs/other-org/projects/project_1/datasets/dataset_1/versions/dv_1/raw/raw.zip"
        },
        versionContext
      )
    ).toThrow(/not under an allowed scope prefix/)
  })

  it("rejects path traversal attempts", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `${versionPrefix}/../sneaky.zip`
        },
        versionContext
      )
    ).toThrow(/path traversal/)
  })

  it("rejects backslash separators", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `${versionPrefix}\\raw.zip`
        },
        versionContext
      )
    ).toThrow(/path traversal/)
  })

  it("rejects URIs that do not match the bucket/key pair", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `${versionPrefix}/raw/raw.zip`,
          uri: "s3://dataforgeai-artifacts/wrong/key.zip"
        },
        versionContext
      )
    ).toThrow(/does not match/)
  })

  it("rejects URIs with non-s3 schemes such as https", () => {
    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `${versionPrefix}/raw/raw.zip`,
          uri: "https://attacker.example.com/raw.zip"
        },
        versionContext
      )
    ).toThrow(/s3:\/\/ scheme/)
  })

  it("accepts a job-scoped artifact key when only platformJobId is provided", () => {
    const ctx = {
      expectedBucket: "dataforgeai-artifacts",
      organizationId: "org_1",
      platformJobId: "job_1",
      projectId: "project_1"
    }

    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey:
            "orgs/org_1/projects/project_1/jobs/job_1/decision_report.json"
        },
        ctx
      )
    ).not.toThrow()
  })

  it("rejects an empty or root-prefixed key", () => {
    expect(() =>
      validator.validate(
        { bucket: "dataforgeai-artifacts", objectKey: "" },
        versionContext
      )
    ).toThrow(ArtifactScopeError)

    expect(() =>
      validator.validate(
        {
          bucket: "dataforgeai-artifacts",
          objectKey: `/${versionPrefix}/raw.zip`
        },
        versionContext
      )
    ).toThrow(ArtifactScopeError)
  })
})
