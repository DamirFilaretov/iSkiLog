import { test, expect, type Page } from "@playwright/test"
import { createTestUser } from "../../db/helpers/users"

async function openQuickAdd(page: Page) {
  const host = new URL(process.env.VITE_SUPABASE_URL!).hostname
  if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("Local Supabase required")
  const { client } = await createTestUser()
  const { error } = await client.auth.updateUser({ data: {
    welcome_completed: true, tutorial_completed: true, default_tasks_seeded: true
  } })
  expect(error).toBeNull()
  const { data } = await client.auth.getSession()
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
  }, { key: `sb-${host.split(".")[0]}-auth-token`, session: data.session })
  await page.goto("/")
  await page.getByRole("button", { name: "Tricks", exact: true }).click()
  return client
}

test("lost replies and an edited manual retry produce one updated set", async ({ page }) => {
  const requestIds: string[] = []
  await page.route("**/rpc/create_set_once", async route => {
    requestIds.push(route.request().postDataJSON().p_request_id)
    // Commit the real write before replacing its reply with a gateway error.
    const response = await route.fetch()
    expect(response.ok()).toBeTruthy()
    if (requestIds.length <= 2) {
      await route.fulfill({ status: 504, json: { message: "Gateway Timeout" } })
    } else {
      await route.fulfill({ response })
    }
  })
  const client = await openQuickAdd(page)
  const save = page.getByRole("button", { name: "Save Set" })
  await page.getByLabel("Time", { exact: true }).fill("10:30")
  await page.getByPlaceholder("What went wrong or felt off?").fill("Balance")
  await save.click()
  await expect(page.getByRole("alert")).toContainText("confirm")
  expect(requestIds).toHaveLength(2)
  await page.getByPlaceholder("minutes").fill("23")
  await save.click()
  await expect(page.getByRole("heading", { name: "Quick Add" })).toBeVisible()
  expect(requestIds).toHaveLength(3)
  expect(new Set(requestIds).size).toBe(1)
  const sets = await client.rpc("fetch_sets_hydrated")
  expect(sets.data).toMatchObject([{ event_type: "tricks", duration_minutes: 23 }])

  await page.getByRole("button", { name: "Tricks", exact: true }).click()
  await page.getByPlaceholder("minutes").fill("23")
  await save.click()
  await expect(page.getByRole("heading", { name: "Quick Add" })).toBeVisible()
  expect(new Set(requestIds).size).toBe(2)
  expect((await client.rpc("fetch_sets_hydrated")).data).toHaveLength(2)

  // Rehydrate from the database, bypassing the in-memory copy.
  await page.goto("/add?id=" + sets.data[0].set_id)
  await expect(page.getByPlaceholder("minutes")).toHaveValue("23")
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("10:30")
  await expect(page.getByPlaceholder("What went wrong or felt off?")).toHaveValue("Balance")
})

test("a truncated success retries safely and Home never requests another user lookup", async ({ page }) => {
  let lookups = 0
  let posts = 0
  page.on("request", request => {
    if (request.method() === "GET" && request.url().includes("/auth/v1/user")) lookups++
  })
  await page.route("**/rpc/create_set_once", async route => {
    const response = await route.fetch()
    expect(response.ok()).toBeTruthy()
    if (++posts === 1) await route.fulfill({ status: 200, body: '{"id":' })
    else await route.fulfill({ response })
  })
  const client = await openQuickAdd(page)
  await page.getByRole("button", { name: "Save Set" }).click()
  await expect(page.getByRole("heading", { name: "Quick Add" })).toBeVisible()
  expect(posts).toBe(2)
  expect(lookups).toBe(0)
  expect((await client.rpc("fetch_sets_hydrated")).data).toHaveLength(1)
})

test("a timeout after commit replays the same key once", async ({ page }) => {
  const requestIds: string[] = []
  await page.route("**/rpc/create_set_once", async route => {
    requestIds.push(route.request().postDataJSON().p_request_id)
    const response = await route.fetch()
    expect(response.ok()).toBeTruthy()
    // Leave the first committed response pending until the app aborts it.
    if (requestIds.length > 1) await route.fulfill({ response })
  })
  const client = await openQuickAdd(page)
  await page.getByRole("button", { name: "Save Set" }).click()
  await expect(page.getByRole("heading", { name: "Quick Add" })).toBeVisible({ timeout: 15000 })
  expect(requestIds).toHaveLength(2)
  expect(requestIds[1]).toBe(requestIds[0])
  expect((await client.rpc("fetch_sets_hydrated")).data).toHaveLength(1)
})
