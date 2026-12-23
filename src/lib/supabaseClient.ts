import { createClient } from "@supabase/supabase-js"

/**
 * Read Supabase project credentials from Vite env variables.
 * Vite only exposes variables that start with VITE_.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

/**
 * Fail fast in development if env vars are missing.
 * This prevents confusing runtime errors later.
 */
if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing Supabase env vars. Check .env.local for VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY."
  )
}

// Supabase waits for the session before calling fetch. Track that boundary
// without logging headers, URLs or bodies, or retaining completed requests.
const dispatched = new WeakSet<AbortSignal>()

export function wasDispatched(signal: AbortSignal) {
  return dispatched.has(signal)
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch(input, init) {
      if (init?.signal && !init.signal.aborted) dispatched.add(init.signal)
      return fetch(input, init)
    }
  },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    /**
     * PKCE is required for native OAuth code exchange (exchangeCodeForSession).
     * Web email/password and regular session flows are unaffected.
     */
    flowType: "pkce"
  }
})
