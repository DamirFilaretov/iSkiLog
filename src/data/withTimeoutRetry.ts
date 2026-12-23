/**
 * Default per-attempt timeout for network operations that can otherwise hang
 * indefinitely on a stale/half-open connection (common on mobile after the app
 * returns from background or switches networks).
 */
export const DEFAULT_TIMEOUT_MS = 8000

/** Number of extra attempts after the first, on retryable failures. */
export const DEFAULT_RETRIES = 1

/**
 * Thrown when a single attempt does not settle within the timeout window.
 * The underlying request's AbortSignal is aborted so the stale socket is freed.
 */
export class RequestTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`)
    this.name = "RequestTimeoutError"
    this.timeoutMs = timeoutMs
  }
}

// Transport failures can happen after a commit, even when status is zero
// (e.g. reading a truncated 200 response). Callers must tolerate a replay.
export function isRetryableError(err: unknown, retryGatewayErrors = false): boolean {
  if (err instanceof RequestTimeoutError) return true
  const { status, name } = (err ?? {}) as { status?: number; name?: string }
  if (status !== undefined) {
    return status === 0 || (retryGatewayErrors && [502, 503, 504].includes(status))
  }
  return name === "AbortError" || err instanceof TypeError
}

export type AttemptFailure = {
  attempt: number
  elapsedMs: number
  retrying: boolean
  error: unknown
  signal: AbortSignal
}

export interface WithTimeoutRetryOptions {
  timeoutMs?: number
  retries?: number
  retryGatewayErrors?: boolean
  onFailure?: (failure: AttemptFailure) => void
}

/**
 * Run an async operation with a per-attempt timeout and automatic retry on
 * retryable failures. The operation receives an AbortSignal that is aborted
 * when its attempt times out, so callers can pass it to fetch/supabase to
 * cancel the stalled request before the retry.
 */
export async function withTimeoutRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: WithTimeoutRetryOptions = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const retries = options.retries ?? DEFAULT_RETRIES

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    const started = Date.now()
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new RequestTimeoutError(timeoutMs))
      }, timeoutMs)
    })

    try {
      return await Promise.race([fn(controller.signal), timeout])
    } catch (err) {
      lastError = err
      const retrying = attempt < retries && isRetryableError(err, options.retryGatewayErrors)
      options.onFailure?.({
        attempt: attempt + 1,
        elapsedMs: Date.now() - started,
        error: err,
        retrying,
        signal: controller.signal
      })
      if (!retrying) throw err
    } finally {
      if (timer) clearTimeout(timer)
    }
    await new Promise(resolve => setTimeout(resolve, 350))
  }

  throw lastError
}
