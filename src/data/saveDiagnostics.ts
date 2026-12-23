import { Capacitor } from "@capacitor/core"
import { wasDispatched } from "../lib/supabaseClient"
import { captureHandledException, captureHandledWarning } from "../lib/sentryHandled"
import { isRetryableError, type AttemptFailure } from "./withTimeoutRetry"

export type SaveStage = "season" | "create" | "update" | "display"

export function saveDiagnostics(requestId: string, editing: boolean) {
  const started = Date.now()
  const context = {
    area: "sets" as const,
    action: editing ? "update" : "create",
    screen: "add_set"
  }
  const common = {
    request_id: requestId,
    platform: Capacitor.getPlatform()
  }
  let stage: SaveStage = "season"
  let lastAttempt = {}
  let uncertain = false

  return {
    start(next: SaveStage) {
      stage = next
      lastAttempt = {}
      uncertain = false
    },
    onFailure({ attempt, elapsedMs, error, retrying, signal }: AttemptFailure) {
      const { code, status, name } = (error ?? {}) as { code?: string; status?: number; name?: string }
      const dispatched = wasDispatched(signal)
      uncertain ||= dispatched && (isRetryableError(error, true) || !status || status >= 500)
      lastAttempt = {
        attempt,
        attempt_ms: elapsedMs,
        dispatched,
        status: status ?? null,
        error_type: name || "PostgrestError",
        error_code: code || null
      }
      if (retrying) {
        captureHandledWarning("Retrying set save", {
          ...context,
          identifiers: { ...common, stage, ...lastAttempt }
        })
      }
    },
    report(error: unknown) {
      // PostgREST details can include a failing row, including personal notes.
      captureHandledException(new Error(`Set save failed during ${stage}`), {
        ...context,
        identifiers: common,
        extra: { stage, elapsed_ms: Date.now() - started, ...lastAttempt }
      })
      const status = (error as { status?: number } | null)?.status
      if (stage === "display") return "Set saved. Reopen History to see it."
      if (status === 401) return "Your session expired. Sign in again to save."
      if (stage === "season") return "Couldn’t load the season. Please try again."
      if (uncertain) return "We couldn’t confirm your save. Tap Save again here to retry safely."
      if (isRetryableError(error, true)) return "Couldn’t connect. Check your connection and try again."
      return "Couldn’t save this set. Check the details and try again."
    }
  }
}
