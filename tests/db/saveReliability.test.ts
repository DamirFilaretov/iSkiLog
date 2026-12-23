import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { anonClient, createTestUser } from "./helpers/users"
import { withAdmin } from "./helpers/admin"

const payload = {
  p_event_type: "tricks", p_date: "2027-01-01", p_season_id: null,
  p_is_favorite: false, p_notes: { summary: "kept" },
  p_duration_minutes: 15, p_trick_type: "hands"
}

describe("Quick Add reliability", () => {
  it("serializes concurrent attempts and keeps one set, subtype and note", async () => {
    const { client, userId } = await createTestUser()
    const args = { p_request_id: randomUUID(), p_payload: payload }
    const results = await Promise.all(Array.from({ length: 5 }, () => client.rpc("create_set_once", args)))
    for (const r of results) expect(r.error).toBeNull()
    expect(new Set(results.map(r => r.data.id)).size).toBe(1)
    expect(results.filter(r => r.data.replayed === false)).toHaveLength(1)
    expect(results.filter(r => r.data.replayed === true)).toHaveLength(4)
    const retry = await client.rpc("create_set_once", args)
    expect(retry.data).toEqual({ id: results[0].data.id, event: "tricks", replayed: true })
    const { rows } = await withAdmin(c => c.query(
      `select t.duration_minutes, n.summary from public.sets s
       left join public.tricks_sets t on t.set_id = s.id
       left join public.set_notes n on n.set_id = s.id where s.user_id = $1`, [userId]))
    expect(rows).toEqual([{ duration_minutes: 15, summary: "kept" }])
    const second = await client.rpc("create_set_once", { ...args, p_request_id: randomUUID() })
    expect(second.error).toBeNull()
    expect(second.data.id).not.toBe(retry.data.id)
    const other = await createTestUser()
    const theirs = await other.client.rpc("create_set_once", args)
    expect(theirs.error).toBeNull()
    expect(theirs.data.id).not.toBe(retry.data.id)
    expect((await anonClient().rpc("create_set_once", args)).error).toBeTruthy()
  })

  it("keeps event fields, notes and calendar data in the original RPC format", async () => {
    const { client } = await createTestUser()
    const { data: season, error } = await client.rpc("ensure_calendar_season", {
      p_year: 2027, p_activate: true
    }).single<{ id: string }>()
    expect(error).toBeNull()
    const cases = [
      {
        input: { p_event_type: "slalom", p_buoys: 4.5, p_rope_length: "16m", p_speed: 34, p_passes_count: 6 },
        expected: { buoys: 4.5, rope_length: "16m", speed: 34, passes_count: 6 }
      },
      {
        input: { p_event_type: "jump", p_attempts: 3, p_made: 2, p_passed: 1, p_distance: 32.5 },
        expected: { jump_subevent: "jump", jump_attempts: 3, jump_made: 2, jump_passed: 1, jump_distance: 32.5 }
      },
      {
        input: { p_event_type: "jump", p_subevent: "cuts", p_cuts_type: "open_cuts", p_cuts_count: 5 },
        expected: { jump_subevent: "cuts", jump_cuts_type: "open_cuts", jump_cuts_count: 5 }
      },
      {
        input: { p_event_type: "other", p_other_name: "Gym", p_other_duration_minutes: 25 },
        expected: { other_name: "Gym", other_duration_minutes: 25 }
      }
    ]
    for (const { input, expected } of cases) {
      const created = await client.rpc("create_set_once", {
        p_request_id: randomUUID(),
        p_payload: {
          ...input, p_season_id: season!.id, p_date: "2027-01-01", p_time_of_day: "10:00",
          p_is_favorite: true, p_notes: { workedOn: "balance" }
        }
      })
      expect(created.error).toBeNull()
      const sets = await client.rpc("fetch_sets_hydrated")
      expect(sets.data).toContainEqual(expect.objectContaining({
        ...expected, set_id: created.data.id, notes_worked_on: "balance", time_of_day: "10:00",
        season_id: season!.id, is_favorite: true
      }))
    }
  })

  it("rolls back a rejected subtype and permits correction with the same key", async () => {
    const { client } = await createTestUser()
    const p_request_id = randomUUID()
    const jump = { ...payload, p_event_type: "jump", p_attempts: 2, p_passed: 3 }
    const invalid = await client.rpc("create_set_once", { p_request_id, p_payload: jump })
    expect(invalid.error?.code).toBe("23514")
    const valid = await client.rpc("create_set_once", { p_request_id, p_payload: { ...jump, p_passed: 1 } })
    expect(valid.error).toBeNull()
    expect(valid.data.replayed).toBe(false)
    expect((await client.from("sets").select("id")).data).toEqual([{ id: valid.data.id }])
  })

  it("preserves past years and activates exactly one season during concurrent launches", async () => {
    const { client } = await createTestUser()
    const ensure = (p_year: number, p_activate = true) =>
      client.rpc("ensure_calendar_season", { p_year, p_activate }).single<{ id: string; is_active: boolean }>()
    const old = await ensure(2026)
    expect(old.error).toBeNull()
    const launches = await Promise.all([ensure(2027), ensure(2027), ensure(2027)])
    for (const r of launches) {
      expect(r.error).toBeNull()
      expect(r.data?.is_active).toBe(true)
      expect(r.data?.id).toBe(launches[0].data?.id)
    }
    expect((await ensure(2025, false)).data?.is_active).toBe(false)
    const seasons = await client.from("seasons").select("start_date,is_active").order("start_date")
    expect(seasons.data).toEqual([
      { start_date: "2025-01-01", is_active: false },
      { start_date: "2026-01-01", is_active: false },
      { start_date: "2027-01-01", is_active: true }
    ])
    expect((await ensure(2026)).data).toMatchObject({ id: old.data!.id, is_active: true })
    const other = await createTestUser()
    expect((await other.client.rpc("set_active_season_atomic", { p_season_id: old.data!.id })).error?.code).toBe("42501")
    expect((await other.client.rpc("create_set_once", {
      p_request_id: randomUUID(), p_payload: { ...payload, p_season_id: old.data!.id }
    })).error).toBeTruthy()
  })

  it("allows the installed client to insert the next active year before calling activation", async () => {
    const { client, userId } = await createTestUser()
    for (const year of [2026, 2027]) {
      const inserted = await client.from("seasons").insert({
        user_id: userId, name: String(year), start_date: year + "-01-01",
        end_date: year + "-12-31", is_active: true
      }).select().single()
      expect(inserted.error).toBeNull()
      expect((await client.rpc("set_active_season_atomic", { p_season_id: inserted.data.id })).error).toBeNull()
    }
    const active = await client.from("seasons").select("name").eq("is_active", true)
    expect(active.data).toEqual([{ name: "2027" }])
    expect((await client.rpc("create_set_with_subtype", payload)).error).toBeNull()
  })
})
