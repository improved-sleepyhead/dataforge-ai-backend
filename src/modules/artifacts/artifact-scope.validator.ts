/**
 * Validates that artifact references stay inside the org/project scope agreed
 * with the Python compute plane. PRD §9.3 defines two key prefixes:
 *   orgs/{orgId}/projects/{projectId}/datasets/{datasetId}/versions/{datasetVersionId}/...
 *   orgs/{orgId}/projects/{projectId}/jobs/{platformJobId}/...
 *
 * The validator is intentionally pure (no Nest decorators) so it can be reused
 * from the upload session flow, the internal job-events controller and the
 * artifact registration path.
 */

export interface ArtifactScopeContext {
  /** Bucket the upload/event must hit. Backend never accepts cross-bucket refs. */
  expectedBucket: string
  organizationId: string
  projectId: string
  /** Optional dataset scope. If omitted, dataset prefix segment is not required. */
  datasetId?: string
  datasetVersionId?: string
  platformJobId?: string
  /**
   * Optional upload-session scope used by the direct-to-object-storage upload
   * flow. Object keys live under
   * `orgs/{org}/projects/{proj}/datasets/{ds}/uploads/{sessionId}/...`
   * until the upload completes and the file is registered as an Artifact
   * inside a `versions/{versionId}` namespace.
   */
  uploadSessionId?: string
}

export interface ArtifactScopeInput {
  bucket: string
  objectKey: string
  /** Optional URI for cross-checking against bucket/objectKey when provided. */
  uri?: string
}

export type ArtifactScopeFailureCode =
  | "ARTIFACT_BUCKET_MISMATCH"
  | "ARTIFACT_KEY_OUT_OF_SCOPE"
  | "ARTIFACT_PATH_TRAVERSAL"
  | "ARTIFACT_URI_MISMATCH"
  | "ARTIFACT_URI_NOT_S3_LIKE"

export class ArtifactScopeError extends Error {
  readonly code: ArtifactScopeFailureCode
  readonly details: Record<string, unknown>

  constructor(
    code: ArtifactScopeFailureCode,
    message: string,
    details: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = "ArtifactScopeError"
    this.code = code
    this.details = details
  }
}

const PATH_TRAVERSAL_PATTERNS = [/(^|\/)\.\.(\/|$)/, /(^|\/)\.(\/|$)/, /\\/]

const SAFE_KEY_SEGMENT = /^[A-Za-z0-9._-]+$/

export class ArtifactScopeValidator {
  validate(input: ArtifactScopeInput, context: ArtifactScopeContext): void {
    this.assertBucket(input, context)
    this.assertSafeKey(input.objectKey)
    this.assertPrefix(input.objectKey, context)
    if (input.uri !== undefined) {
      this.assertUri(input.uri, input.bucket, input.objectKey)
    }
  }

  buildVersionScopedPrefix(context: {
    organizationId: string
    projectId: string
    datasetId: string
    datasetVersionId: string
  }): string {
    return [
      "orgs",
      context.organizationId,
      "projects",
      context.projectId,
      "datasets",
      context.datasetId,
      "versions",
      context.datasetVersionId
    ].join("/")
  }

  buildJobScopedPrefix(context: {
    organizationId: string
    projectId: string
    platformJobId: string
  }): string {
    return [
      "orgs",
      context.organizationId,
      "projects",
      context.projectId,
      "jobs",
      context.platformJobId
    ].join("/")
  }

  buildUploadSessionScopedPrefix(context: {
    organizationId: string
    projectId: string
    datasetId: string
    uploadSessionId: string
  }): string {
    return [
      "orgs",
      context.organizationId,
      "projects",
      context.projectId,
      "datasets",
      context.datasetId,
      "uploads",
      context.uploadSessionId
    ].join("/")
  }

  private assertBucket(
    input: ArtifactScopeInput,
    context: ArtifactScopeContext
  ): void {
    if (input.bucket !== context.expectedBucket) {
      throw new ArtifactScopeError(
        "ARTIFACT_BUCKET_MISMATCH",
        "Artifact bucket is outside the configured object storage bucket.",
        { bucket: input.bucket, expectedBucket: context.expectedBucket }
      )
    }
  }

  private assertSafeKey(objectKey: string): void {
    if (objectKey.length === 0 || objectKey.startsWith("/")) {
      throw new ArtifactScopeError(
        "ARTIFACT_KEY_OUT_OF_SCOPE",
        "Artifact object key is empty or starts with a leading slash.",
        { objectKey }
      )
    }

    for (const pattern of PATH_TRAVERSAL_PATTERNS) {
      if (pattern.test(objectKey)) {
        throw new ArtifactScopeError(
          "ARTIFACT_PATH_TRAVERSAL",
          "Artifact object key contains a path traversal sequence.",
          { objectKey }
        )
      }
    }

    const segments = objectKey.split("/")
    for (const segment of segments) {
      if (!SAFE_KEY_SEGMENT.test(segment)) {
        throw new ArtifactScopeError(
          "ARTIFACT_KEY_OUT_OF_SCOPE",
          "Artifact object key contains an unsafe segment.",
          { objectKey, segment }
        )
      }
    }
  }

  private assertPrefix(objectKey: string, context: ArtifactScopeContext): void {
    const allowed = this.collectAllowedPrefixes(context)
    const matches = allowed.some(
      prefix => objectKey === prefix || objectKey.startsWith(`${prefix}/`)
    )

    if (!matches) {
      throw new ArtifactScopeError(
        "ARTIFACT_KEY_OUT_OF_SCOPE",
        "Artifact object key is not under an allowed scope prefix.",
        { allowedPrefixes: allowed, objectKey }
      )
    }
  }

  private collectAllowedPrefixes(context: ArtifactScopeContext): string[] {
    const prefixes: string[] = []

    if (context.datasetId && context.datasetVersionId) {
      prefixes.push(
        this.buildVersionScopedPrefix({
          datasetId: context.datasetId,
          datasetVersionId: context.datasetVersionId,
          organizationId: context.organizationId,
          projectId: context.projectId
        })
      )
    }
    if (context.platformJobId) {
      prefixes.push(
        this.buildJobScopedPrefix({
          organizationId: context.organizationId,
          platformJobId: context.platformJobId,
          projectId: context.projectId
        })
      )
    }
    if (context.uploadSessionId && context.datasetId) {
      prefixes.push(
        this.buildUploadSessionScopedPrefix({
          datasetId: context.datasetId,
          organizationId: context.organizationId,
          projectId: context.projectId,
          uploadSessionId: context.uploadSessionId
        })
      )
    }

    if (prefixes.length === 0) {
      // Nothing dataset-/job-scoped: still require org/project scope.
      prefixes.push(
        ["orgs", context.organizationId, "projects", context.projectId].join(
          "/"
        )
      )
    }

    return prefixes
  }

  private assertUri(uri: string, bucket: string, objectKey: string): void {
    if (!uri.startsWith("s3://")) {
      throw new ArtifactScopeError(
        "ARTIFACT_URI_NOT_S3_LIKE",
        "Artifact URI must use the s3:// scheme.",
        { uri }
      )
    }

    const expected = `s3://${bucket}/${objectKey}`
    if (uri !== expected) {
      throw new ArtifactScopeError(
        "ARTIFACT_URI_MISMATCH",
        "Artifact URI does not match the registered bucket/objectKey pair.",
        { expected, uri }
      )
    }
  }
}
