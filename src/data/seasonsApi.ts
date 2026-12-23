import { supabase } from "../lib/supabaseClient"
import type { Season } from "../types/sets"

/**
 * Fetch all seasons for the logged in user.
 */
export async function fetchSeasons(): Promise<Season[]> {
  const { data, error } = await supabase
    .from("seasons")
    .select("*")
    .order("start_date", { ascending: false })

  if (error) throw error
  if (!data) return []

  return data.map(s => ({
    id: s.id,
    name: s.name,
    startDate: s.start_date,
    endDate: s.end_date,
    isActive: s.is_active
  }))
}

// The database serializes creation and activation for this account. A lost
// response can be retried without inserting a second calendar-year season.
export async function ensureCalendarSeason(year: number, activate: boolean, signal: AbortSignal): Promise<Season> {
  const { data, error, status } = await supabase.rpc("ensure_calendar_season", {
    p_year: year,
    p_activate: activate
  }).abortSignal(signal).single<{
    id: string
    name: string
    start_date: string
    end_date: string
    is_active: boolean
  }>()

  if (error) throw Object.assign(error, { status })
  if (!data?.id) throw new Error("Missing calendar season")
  return {
    id: data.id,
    name: data.name,
    startDate: data.start_date,
    endDate: data.end_date,
    isActive: data.is_active
  }
}

/**
 * Update start and end dates for a season.
 */
export async function updateSeasonDates(args: {
  seasonId: string
  startDate: string
  endDate: string
}): Promise<void> {
  const { error } = await supabase
    .from("seasons")
    .update({
      start_date: args.startDate,
      end_date: args.endDate
    })
    .eq("id", args.seasonId)

  if (error) throw error
}
