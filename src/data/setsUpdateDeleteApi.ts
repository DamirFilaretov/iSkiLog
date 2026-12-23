// src/data/setsUpdateDeleteApi.ts
import { supabase } from "../lib/supabaseClient"
import type { EventKey, SkiSet } from "../types/sets"
import { buildUpdateSetSubtypeRpcPayload } from "./setSubtypeRpcPayload"
import { withTimeoutRetry, type AttemptFailure } from "./withTimeoutRetry"

/**
 * Update a set through a single transactional RPC in Supabase.
 */
export async function updateSetInDb(args: {
  set: SkiSet
  previousEvent: EventKey
  onFailure?: (failure: AttemptFailure) => void
}): Promise<void> {
  const { set, previousEvent } = args
  const payload = buildUpdateSetSubtypeRpcPayload(set, previousEvent)

  await withTimeoutRetry(async signal => {
    const { error, status } = await supabase
      .rpc("update_set_with_subtype", payload)
      .abortSignal(signal)
    if (error) throw Object.assign(error, { status })
  }, { onFailure: args.onFailure })
}

/**
 * Delete a set in Supabase.
 * Cascades delete to subtype tables via FK on delete cascade.
 */
export async function deleteSetFromDb(id: string): Promise<void> {
  const { error } = await supabase.from("sets").delete().eq("id", id)
  if (error) throw error
}

export async function updateSetFavoriteInDb(args: {
  id: string
  isFavorite: boolean
}): Promise<void> {
  const { error } = await supabase
    .from("sets")
    .update({ is_favorite: args.isFavorite })
    .eq("id", args.id)

  if (error) throw error
}
