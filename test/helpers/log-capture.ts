/**
 * Captures NestJS Logger output for the duration of a security e2e test.
 *
 * The Nest Logger is the canonical structured-log boundary for the backend;
 * pino-style transports forward through `process.stdout`. We wrap stdout/
 * stderr writes for the test process so any log line emitted by application
 * code (filters, services, guards) is available for the PII-sentinel scan
 * required by acceptance criterion #8.
 */
type StreamWrite = (chunk: unknown, encoding?: unknown, cb?: unknown) => boolean

interface CapturedStream {
  original: StreamWrite
  stream: NodeJS.WriteStream
}

export class LogCapture {
  private readonly buffer: string[] = []
  private readonly captured: CapturedStream[] = []

  start(): void {
    if (this.captured.length > 0) return
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write.bind(stream) as StreamWrite
      this.captured.push({ original, stream })
      // Patch write so the original output still happens but we also append
      // to the buffer.
      stream.write = ((
        chunk: unknown,
        encoding?: unknown,
        cb?: unknown
      ): boolean => {
        try {
          if (typeof chunk === "string") this.buffer.push(chunk)
          else if (Buffer.isBuffer(chunk)) this.buffer.push(chunk.toString())
        } catch {
          // best-effort; never throw from write hook
        }
        return original(chunk, encoding as never, cb as never)
      }) as typeof stream.write
    }
  }

  stop(): void {
    while (this.captured.length > 0) {
      const entry = this.captured.pop()
      if (entry) {
        entry.stream.write = entry.original as typeof entry.stream.write
      }
    }
  }

  contents(): string {
    return this.buffer.join("")
  }

  reset(): void {
    this.buffer.length = 0
  }
}
