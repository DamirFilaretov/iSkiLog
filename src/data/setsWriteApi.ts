import { supabase } from "../lib/supabaseClient"
import type { SkiSet } from "../types/sets"
import { buildCreateSetSubtypeRpcPayload } from "./setSubtypeRpcPayload"
import { withTimeoutRetry, type AttemptFailure } from "./withTimeoutRetry"

type CreateResult = { id: string; event: SkiSet["event"]; replayed: boolean }

export async function createSet(
  set: SkiSet,
  requestId: string,
  onFailure: (failure: AttemptFailure) => void
): Promise<CreateResult> {
  const payload = buildCreateSetSubtypeRpcPayload(set)

  return withTimeoutRetry(async signal => {
    const { data, error, status } = await supabase
      .rpc("create_set_once", { p_request_id: requestId, p_payload: payload })
      .abortSignal(signal)
    if (error) throw Object.assign(error, { status })
    if (!data?.id || typeof data.id !== "string" || typeof data.replayed !== "boolean" ||
        !["jump", "slalom", "tricks", "other"].includes(data.event)) {
      throw new Error("Missing save confirmation")
    }
    return data
  }, { retryGatewayErrors: true, onFailure })
}
