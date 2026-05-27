/**
 * Thin abstraction over fetch so unit tests can inject a fake transport
 * without monkey-patching globals. The real implementation calls the
 * Node.js global fetch (Node >=18) with explicit timeouts.
 */

export interface ComputeHttpRequest {
  body?: string
  headers: Record<string, string>
  method: string
  timeoutMs: number
  url: string
}

export interface ComputeHttpResponse {
  body: string
  headers: Record<string, string>
  status: number
}

export interface ComputeHttpClient {
  send(request: ComputeHttpRequest): Promise<ComputeHttpResponse>
}

/**
 * DI token used for swapping ComputeHttpClient implementations. Tests bind
 * a stub; runtime binds NodeFetchComputeHttpClient.
 */
export const COMPUTE_HTTP_CLIENT = Symbol("COMPUTE_HTTP_CLIENT")

export class NodeFetchComputeHttpClient implements ComputeHttpClient {
  async send(request: ComputeHttpRequest): Promise<ComputeHttpResponse> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), request.timeoutMs)
    try {
      const response = await globalThis.fetch(request.url, {
        body: request.body,
        headers: request.headers,
        method: request.method,
        signal: controller.signal
      })
      const body = await response.text()
      const headers: Record<string, string> = {}
      response.headers.forEach((value, key) => {
        headers[key] = value
      })
      return { body, headers, status: response.status }
    } finally {
      clearTimeout(timer)
    }
  }
}
