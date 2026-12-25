# Stack migration spec

The plan for moving Budmintan from plain JS on GitHub Pages and Supabase to TypeScript + Vite + Preact on a Cloudflare Worker with D1, one phase at a time, without a broken club night. Written for Claude, who does all development. Owner-facing summary: the Claude Docs doc "แผน Tech Stack ระยะยาว Budmintan" (25 Oct 2026), written before the move to Cloudflare D1 was decided.

## Status

Update this table at every gate. Work only on the first phase that is not Done.

| Phase | Goal | Status |
|---|---|---|
| 0 | Real nights on the current app | Closed 25 Dec 2026: the database is paused, so the real nights are played after Phase 1 |
| 1 | One Cloudflare Worker + D1, staging | Live since 25 Dec 2026. Done after the owner has checked it on the real iPad and played the first night on it |
| 2 | TypeScript + Vite, UI unchanged | Not started |
| 3 | Preact, one tab at a time | Not started |
| 4 | Sell-ready (outline only) | Not started |

## Owner decisions

Made 25 Oct 2026 unless dated otherwise.

- **Leave Supabase for Cloudflare Workers + D1** (25 Dec 2026). Supabase Free allows two active projects and both slots are needed elsewhere. Keep the existing data; no hurry to run a night.
- Claude is the only developer. Pick for Claude's speed and safety, not for hiring.
- No App Store or Google Play for now. Stay a PWA.
- Selling will be a monthly subscription per club. Plans are not decided: build nothing plan-specific until the owner decides.
- Target stack: TypeScript (strict), Vite, Preact, one Cloudflare Worker (static files and API), D1, GitHub Actions.
- **Free plans only until the first paying club** (27 Oct 2026): GitHub Free, Cloudflare Workers Free and D1 Free. No domain purchase: Phase 1 uses `<name>.workers.dev`. Buying a domain later means one more URL change and reinstall, so do it once, at Phase 4 at the latest.
- **Stack and design review** (25 Dec 2026): keep the direction, no rebuild. The Worker is TypeScript from the start; a night carries a version so an old copy cannot overwrite a newer one; D1 is created in Asia-Pacific. Order after Phase 1: three real nights, Phase 2 (which also splits `app.js` into modules), a service worker, and only then decide whether Phase 3 (Preact) is still worth doing. Buy a domain before selling. Not now: Next.js, React, an ORM, microservices, an event log, Durable Objects.
- **Free-plan guards.** Limits are shared by the whole Cloudflare account and reset at 07:00 Bangkok time (checked in Cloudflare's docs, 25 Dec 2026): 100,000 requests a day, 100,000 D1 rows written a day, 500 MB per database, 7 days of Time Travel. Past a limit the API fails until the reset; the app keeps working from the device's cache. Warn at 70 %, and keep a private weekly export. Move to Workers Paid (from $5 a month) at the first paying club. Check the pricing page before relying on a figure.

## Invariants

These hold in every phase. A phase that breaks one is not done.

1. **Green.** Every suite passes: `npm test`, `npm run e2e`, `npm run explore`, `npm run test:db`, `npm run uat`. Record the counts at the start of a phase (the baseline) and end with the same or more passing checks. Last known baseline (22 Oct 2026): unit 26, flows 144, smoke 35, a11y 45, UAT 53 pass / 0 fail / 5 manual, explore 20/20. After step 3 of Phase 1 (25 Dec 2026): unit 33, API 72, smoke 35, flows 182, devices 37, a11y 132, UAT 54 / 0 / 4, explore 20/20.
2. **Unsynced data survives the upgrade.** A phone may hold a local cache with `dirty: true` written by the old build. The new build reads it and syncs it. Keep these localStorage keys and their meaning: `bmm-cache-<userId>-<clubId>` (`{ S, dirty, … }`, `S.v === 4`), `bmm-club-<userId>`, `bmm-theme`, `bmm-wake`, `bmm-logs`, `bmm-upd`, `bmm-dev`.
3. **The `db.js` contract is frozen.** Function names, arguments, returned shapes and error codes stay as they are while the inside moves from Supabase to the API, so `app.js` cannot tell the difference except at sign-in. Once Phase 1 is Done, Phases 2 and 3 add no database migrations.
4. **Tests run the real thing.** The e2e suites run against the Worker on a local D1, and no second copy of the database rules is kept.
5. **Same behaviour, same look.** Product rules in `CLAUDE.md` still apply (Thai UI, no emoji, 44 px targets, colour tokens, never auto-draw, matching and rating rules). A visible change during a migration phase is a bug unless the owner asked for it.
6. **Safe deploys.** Work on a branch `stack/phase-N[-step]`. Merge to `main` only when green and after the owner says OK. Never merge between 17:00 and 24:00 Asia/Bangkok, when nights run.

## Phase 0: real nights (owner)

Gate to leave: the owner has run 3 real nights on the current app with no serious bug. Claude fixes bugs on the current code during this phase; no stack work.

## Phase 1: Cloudflare Worker + D1

Goal: the same app, same look and same rules, served by one Worker on `<name>.workers.dev` with its data in D1. Supabase is no longer needed.

Shape:

- One Worker serves the static files and `/api/*`. No front-end build step. `.assetsignore` keeps `docs/`, `tests/`, `supabase/`, `.claude/` and `CLAUDE.md` off the site.
- `js/db.js` keeps its function names, the shapes it returns and its error codes (`P0002`, `23505`); inside, it calls `fetch('/api/…')`. `js/algo.js` is not touched. `js/app.js` changes only for sign-in, forgotten passwords and the redirect.
- New files: `worker/`, `d1/migrations/`, `wrangler.jsonc`, `.assetsignore`.

Design points:

1. **Sync.** `sync_session` deletes and rewrites the whole night on each save. D1 Free allows 100,000 written rows a day for the account, so the new one upserts from `json_each`, writes only rows that changed, addresses a match by `(session_id, seq)`, and runs in one `batch()` so it all lands or none does. Sending it twice gives the same result.
2. **Permissions.** D1 has no row level security. Every route goes through one `requireClub(user, clubId)` and checks that a player belongs to the night's club. Every case in `tests/db/permissions.sql` becomes an API test.
3. **Sign-in.** An `HttpOnly` cookie; D1 stores only a hash of the token. A free Worker has 10 ms of CPU per request, so the browser stretches the password (PBKDF2) and the server hashes that again with a salt and limits failed attempts. The device keeps the admin's id and email so the app still opens offline.
4. **Passwords.** Old ones cannot be moved. Each admin sets a new one from a single-use link. Forgot-password email goes away; another admin makes a reset link, and a script makes a link for the owner. **Admins are invited by link** (owner's call, 25 Dec 2026): no one sets a password for someone else. `add` gives a single-use link, good for 7 days, that the admin sends over LINE; a new person sets a password with it, someone with an account signs in first. `reset` gives a 24-hour link. Step 3 builds the screens; the one for `sign_in_first` must say what to do when someone else already registered the email (use another email, or a link from the owner's script).
5. **Two devices.** Realtime becomes a check every 8 s while the page is visible, with the same rules as `onRemoteNight`. The players' page goes from 8 s to 15 s to stay inside 100,000 requests a day.
6. **Safety.** Security headers and a CSP, `qrcode-generator` served from the repo, input checks and size limits on every route, `Origin` check on writes, rate limits on sign-in and the live page, secrets only in Cloudflare. Staging is a separate Worker and a separate D1.

Steps:

1. Repo groundwork: skills, CI, this file, no more keep-awake job.
2. Worker, D1 schema, API and permission tests, staging. The current app is not affected.
   Staging is `budmintan-staging.budmintan.workers.dev` (test data only; `npx wrangler deploy --env staging`). Measured there on 25 Dec 2026, CPU median / p99: sign-in 4.1 / 5.5 ms, sync of a full night 3.6 / 6.0 ms. Lists of past nights took 21 ms for 50 nights, so a page is at most 10: `days` 5.5 / 6.9 ms, `nights` 5.7 / 10.6 ms, `nights?full=1` 6.6 / 8.5 ms (15 requests each, none failed).
3. Switch `db.js`, `live.js` and sign-in. `db.js` must fetch past nights page by page (`after` = `next`), 10 nights a page. `app.js` also has to handle two cases, and the owner sees the screens first:
   - `CONFLICT`: another device saved first.
   - `P0002` after the night was closed elsewhere. Today `runSync` opens a new night and sends every match again. Reproduced on the current app on 25 Dec 2026: a match saved before the closing was stored in both nights, and the ratings carried by the closing went back to the values from before the night. Only matches that are not in the closed night may be sent, on top of the ratings it carried.

   The e2e suites run against the real Worker on a local D1, replacing `tests/fake-supabase.js`. Pages opened on `github.io` forward to the new address.
   Built 25 Dec 2026 (`js/merge.js`, `startMerge` in `js/app.js`, `tests/devices.js`). Main device for checks: 11-inch iPad on its side (owner, 25 Dec 2026).
4. Move the data. The owner frees a Supabase slot and resumes the project; open the old app on every device that used it and wait for "saved", because unsynced data does not follow to a new address. Export every table with its ids and the admins' emails, **outside this public repo**. Import with the same ids, then compare row counts, every member's MMR and every result.
   Done 25 Dec 2026: exported with a checksum, imported with `tools/import-supabase.js`, every value of every row compared. The owner confirmed that no device held unsaved results.
5. Merge step 3 after the owner's OK.

Checked on staging, 25 Dec 2026 (iPad landscape, Chromium): an evening of 24 people and 40 matches with two devices and one conflict stored 40 matches, no losses or doubles, about 450 rows written by the saves; a restore with Time Travel took 3 seconds and gave back identical totals. CPU median 2 to 3 ms; the 99th percentile was 10 to 21 ms, over the 10 ms of the free plan, on a few requests per run. Cloudflare failed none of them. Watch this in the first real nights.

Done when: a full trial night (24 people, about 40 matches) works on the real address and writes no more than 10,000 rows; CPU of sign-in and sync is measured on the deployed Worker; a database restore was rehearsed on staging; `/CLAUDE.md` and `/docs/` return 404; Status says Done.

Rollback: before step 5 the old app is untouched. After it, revert the merge and resume Supabase; nights played on the new system would have to be copied back by hand. **Do not delete the Supabase project**: a paused one can be restored for a year.

## Phase 2: TypeScript + Vite, UI unchanged

Goal: a typed, bundled build of the same app. No rendering changes.

Entry: Phase 1 Done; baseline recorded.

Target layout:

```
src/
  core/      algo.ts (from js/algo.js), types.ts (the S v4 shape)
  data/      db.ts (from js/db.js), config.ts
  app/       main.ts (from js/app.js)
  live/      live.ts (from js/live.js)
css/app.css  unchanged
index.html, live.html   Vite entries
```

Steps:

1. Vet and pin exact versions of `vite` and `typescript` with the dependency-vetting skill. Add no other runtime dependency in this phase.
2. `vite.config.ts`: `base: './'`, two inputs (`index.html`, `live.html`), output `dist/`, `define: { __APP_VERSION__ }` = short git sha + build time. Keep `img/`, icons and `manifest.webmanifest` as public files.
3. Port `js/algo.js` to `src/core/algo.ts` as an ES module with named exports and the same names. Write `src/core/types.ts` from the State shape in `CLAUDE.md`. Strict mode, no `any`.
4. Golden test before deleting `js/algo.js`: for the explore seeds and a recorded real night, run old and new algo side by side and assert identical draws (same random source) and ratings equal to 1e-9. Keep the test as `tests/algo.golden.test.ts` with fixtures, not the old file.
5. Port `js/db.js` to `src/data/db.ts` (strict) and `js/config.js` to `src/data/config.ts`. Write the row types by hand from `d1/migrations/`.
6. Move `js/app.js` to `src/app/main.ts` with `// @ts-nocheck` on line 1, imports instead of globals. Same for `live.ts`.
7. Versioning: remove `tools/stamp.js`, `npm run stamp`, `?v=` links and the stamp unit test. `myStamp()` returns `__APP_VERSION__`. `checkUpdate()` keeps its behaviour (fetch `index.html?check=<now>` with `no-store`, reload once per new version, never while an input has focus) but compares the hashed entry script name instead of `?v=`. Error logs keep sending the version.
8. Tests: `tests/algo.test.js` imports from `src/core` (Node 22 runs `.ts` by type stripping; add `--experimental-strip-types` if it does not). The e2e, explore, a11y and UAT servers serve `dist/`; their npm scripts run `npm run build` first.
9. Upgrade test (Playwright): build the last pre-phase commit in a git worktree, load it, make a change while offline so the cache is `dirty`, then load the new build on the same origin and assert the change reaches the local database.
10. Scripts: `typecheck` (`tsc --noEmit`), `build`, `preview`. Add typecheck, golden and build to `.github/workflows/ci.yml`.
11. Cloudflare: build command `npm run build`, output `dist`. The Worker's asset directory becomes `dist`, and hashed files get a long cache time.
12. Update `CLAUDE.md`: Hosting paragraph (no stamp, hashed assets), Commands, the `algo.js`/`app.js` paths everywhere they are named.

Done when: Invariants hold against `dist/`; golden and upgrade tests pass; `tsc` is clean with strict on `src/core` and `src/data`; one real night has run on the new build; Status says Done.

Rollback: roll the Worker back to the last Phase 1 version; revert the merge.

## Phase 3: Preact, one tab at a time

Goal: views as Preact components, strict types everywhere, same DOM and look.

Entry: Phase 2 Done and one real night on it.

Pattern (strangler):

- Vet and pin `preact` and `@preact/preset-vite`. Add nothing else without a reason written in this file.
- `src/app/store.ts` holds `S` and `ui` and a `subscribe()`; `changed()` and `render()` notify it. Components read through a `useStore()` hook and change state only through the existing action functions, so undo, sync and the cache keep one path.
- `render()` mounts the Preact view into `#view` for migrated tabs and keeps the `innerHTML` path for the rest. Delegated `data-act` click handlers keep working for unmigrated markup.
- Clock ticks stay in place: a 30 s timer updates only the text of `courtAge`/`waitText`/`hmSince` nodes; nothing remounts, so a tap during the tick still hits its button.
- Keep every id, class and data attribute the tests and CSS use. Changing a selector means changing the test in the same commit, on purpose.
- Move each tab's Thai strings into `src/i18n/th.ts` while migrating it.

Order, one PR each: Settings → People → Rank → Summary → Courts (with banner, dock, toast and header last). Courts goes last because it is used during play.

Each tab is done when: e2e, a11y and UAT are green; before/after screenshots (phone and iPad, light and dark) show no change that was not asked for, checked by looking at them; the tab file has no `@ts-nocheck`.

Phase done when: no `innerHTML` views remain, `@ts-nocheck` is gone, strict everywhere, `CLAUDE.md` describes the component layout, Status says Done.

Rollback: revert the tab's PR; the other tabs are independent.

## Phase 4: sell-ready (outline)

Write a spec section here for each item, and get the owner's OK, before building it.

- Local storage in IndexedDB, reading the old localStorage cache once.
- Sync as an append-only event log replayed into state (ratings are already replayed), replacing last-save-wins between two admins.
- Monthly billing per club once the owner picks plans: `clubs.plan`, `clubs.paid_until`, payment webhook in the Worker.
- Self sign-up with email verification and rate limits; privacy page; club data export and deletion (PDPA).
- A service worker for offline start, with an explicit update prompt.
- Workers Paid (30 days of database history) and an uptime check.
- Live view pushed from a Durable Object per club, once polling gets near the request limit.
- A full security audit.

## Owner-only actions

Anything involving money, accounts, DNS, dashboard settings, repo visibility or deploy timing. Ask in one short Thai message listing exactly what to click, then wait.
