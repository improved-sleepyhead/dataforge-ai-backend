/**
 * Frontend-facing JobEvent response (PRD §4.3 / §5.7). Payload is redacted
 * metadata only — never raw PII, raw text, file content or signed URL bodies.
 */
export interface JobEventDto {
  artifactIds: string[]
  createdAt: string
  id: string
  message: null | string
  payload: null | Record<string, unknown>
  platformJobId: string
  progress: null | number
  stage: string
  status: string
  stepCount: null | number
  stepIndex: null | number
}

export interface JobEventListResponseDto {
  items: JobEventDto[]
}
