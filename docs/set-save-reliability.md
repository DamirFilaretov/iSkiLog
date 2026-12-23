# Reliable Quick Add and the iPhone release

The September 11 iPhone release predates PR #48. The September investigation recorded a gateway timeout. A delayed session lookup and a lost response can produce similar symptoms. The original phone request cannot be identified from the remaining logs.

## 1. Give each new set a stable identity

Generate a random request ID for a new form and reuse it for every automatic and manual retry in that form. Serialize concurrent requests per account and ID in Postgres. Keep the existing transactional set writer and its season ownership checks. Return the original set ID for retries. Keep the previous RPC available for installed apps. Never merge sets merely because the athlete logged identical results. Leave existing data alone.

Test five simultaneous creates, a lost reply followed by a retry, two intentional identical sets, different owners using the same ID, rollback after invalid data and the legacy client. Verify the note and event rows too. Reopen each event to check that the read function returns the saved time and notes before editing.

## 2. Remove the extra sign-in check on Home

Read the current account ID from the existing auth provider when loading goals. Filter by that ID, retain database access policies and per-account caching, and cancel the read on navigation. Test that a slow goals read cannot delay Quick Add. An actual session refresh can still take time.

## 3. Recover from transient failures

Keep the eight-second limit per attempt. Pause 350 ms before one automatic retry. Retry HTTP 502, 503 and 504 responses only for the new create and season operations. Updates keep their original transport-only policy. Preserve the form after an uncertain outcome and distinguish this from a rejected input. Test lost and malformed responses, offline behavior, a stalled session, gateway errors, and validation errors. Verify that manual retries keep the original request ID.

## 4. Diagnose incidents

Record the operation, attempt, elapsed time, HTTP status, error code, platform and request ID in Sentry. Record recovered failures too. Exclude form contents, notes, credentials and raw response bodies from these diagnostics. Check the release configuration and verify a simulated failure locally.

## 5. Roll over seasons safely

Reuse or create a calendar-year season in one transaction. Serialize by account and deactivate the previous year before activating a new one. Cover the installed app's direct active-season insert as well as the new client. Preserve historical seasons and avoid switching the active year when backdating a set. Test December to January, repeated calls, simultaneous launches and ownership.

## 6. Ship in dependency order

Rebuild an isolated local database from the migrations. Run database, unit, browser, type and build checks. Verify the old and new clients against the upgraded schema. Review the migration list before deploying the database first. Then deploy the web build, sync native assets and build the iPhone release in Xcode Cloud. Verify Quick Add, relaunch, history and session recovery on TestFlight before App Store submission. Check Sentry by release after rollout. If an app regression appears, roll back the web client or pause the mobile rollout while keeping the compatible database functions available.

### Release checklist for 1.1.1 (build 34)

- [ ] Check that the existing `20260913193858_add_set_notes_rls_policies` matches production and the only pending migrations are `20261223000834_calendar_season_rollover`, `20261223000912_reliable_set_saves` and `20261223002101_return_saved_set_time`. Apply them in order through the normal Supabase migration workflow. The app calls both new functions. A preview pointed at an older schema will fail to load.
- [ ] With a signed-in test account, open the previous iPhone build against the upgraded test backend and add a set. Verify the existing active year and the first launch after January 1. On the new build, log an older year and confirm Home still shows the current year.
- [ ] Verify `VITE_SENTRY_DSN` for Vercel and Xcode Cloud. Use a distinct release identifier for each build. The Xcode script defaults to the commit ID. Keep upload credentials in build settings. Set `SENTRY_UPLOAD_SOURCEMAPS=false` when doing local builds without uploads.
- [ ] Deploy the web client and check sign-in, Quick Add, edits and History. Then test a signed iPhone build in TestFlight on Wi-Fi and cellular, including backgrounding during a save. Check that a retry in the same form produces one record after relaunch. Submit only after device checks pass.
- [ ] In Sentry, filter by `area:sets action:create screen:add_set`. Inspect stage, status, attempt, elapsed time and request ID. A false `dispatched` flag means the client never reached fetch for that attempt. A true value cannot establish that the server committed. Correlate with the matching request ID on the owner's set and API logs.
- [ ] For a rollback, keep the additive schema and both versions of the writer available. Avoid deleting possible duplicates based on the time between sets.

### Scope of retry protection

The key lives in the open form. A new form, browser reload or app restart starts a new request. Check History before re-entering an unconfirmed set after closing the form. The database retains the key with the set until deletion. Older mobile clients still use their original save flow until upgraded. The database changes also support season rollover and returning saved times for those clients.

The browser regressions in `tests/e2e/specs/save-reliability.spec.ts` exercise a real local database. They replace responses after commit to check gateway timeouts, truncated responses, and the eight-second timer. Run them with `npm run e2e -- save-reliability.spec.ts` on a disposable local stack. The repository's regular Playwright setup resets the local database.
