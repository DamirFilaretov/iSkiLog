import { describe, expect, it, vi } from "vitest"
import { captureHandledException, captureHandledWarning } from "../lib/sentryHandled"
import { wasDispatched } from "../lib/supabaseClient"
import { saveDiagnostics } from "./saveDiagnostics"
import { RequestTimeoutError } from "./withTimeoutRetry"

vi.mock("../lib/supabaseClient", () => ({ wasDispatched: vi.fn() }))
vi.mock("../lib/sentryHandled", () => ({
  captureHandledException: vi.fn(),
  captureHandledWarning: vi.fn()
}))

describe("set save diagnostics", () => {
  it("reports the retry, stage and status without the response body", () => {
    vi.mocked(wasDispatched).mockReturnValue(true)
    const diagnostics = saveDiagnostics("save-key", false)
    diagnostics.start("create")
    const error = { status: 504, message: "private-note", details: "private-note" }
    const failure = { elapsedMs: 5200, error, signal: new AbortController().signal }
    diagnostics.onFailure({ ...failure, attempt: 1, retrying: true })
    diagnostics.onFailure({ ...failure, attempt: 2, retrying: false })
    expect(diagnostics.report(error)).toContain("confirm")
    expect(captureHandledWarning).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      identifiers: expect.objectContaining({ attempt: 1, status: 504, request_id: "save-key" })
    }))
    expect(captureHandledException).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({
      extra: expect.objectContaining({ stage: "create", status: 504, attempt: 2, dispatched: true })
    }))
    for (const capture of [captureHandledWarning, captureHandledException]) {
      expect(JSON.stringify(vi.mocked(capture).mock.calls)).not.toContain("private-note")
    }
  })

  it("distinguishes a wait for authentication from an unconfirmed write", () => {
    vi.mocked(wasDispatched).mockReturnValue(false)
    const diagnostics = saveDiagnostics("auth-wait", false)
    diagnostics.start("create")
    const error = new RequestTimeoutError(8000)
    diagnostics.onFailure({
      elapsedMs: 8000, attempt: 2, signal: new AbortController().signal, retrying: false, error
    })
    expect(diagnostics.report(error)).toContain("connect")
    expect(captureHandledException).toHaveBeenLastCalledWith(expect.any(Error), expect.objectContaining({
      extra: expect.objectContaining({ attempt_ms: 8000, dispatched: false, error_type: "RequestTimeoutError" })
    }))
  })
})
