# CLAUDE.md

Context for anyone changing this repo. Read it before editing. Keep it current when a decision changes.

## Product decisions (agreed with the owner, Oct 2026)

- **Admin only.** One admin runs the night on an iPad or phone. Players never log in. Don't add player accounts, sign-up, or public pages unless asked. The one public page is `live.html` (owner asked, 22 Oct 2026): a read-only view of tonight opened by a per-night secret link/QR, showing first names, birds, courts, next four and the queue, never MMR or history.
- **Clubs (ก๊วน).** Every player and night belongs to a club; admins are per club (`club_admins`). An admin can create another club from Settings and becomes its admin, then adds that club's admins. No self sign-up (owner's choice, Oct 2026).
- **Cloudflare D1 is the system of record** since 25 Dec 2026: every row was copied from Supabase with the same ids and compared value by value (`tools/import-supabase.js`). The Supabase project stays paused as the last copy of the old data: **never delete it**. The Google Sheet report was removed (owner's call, 21 Oct 2026); results leave the app as a LINE summary text.
- **Main device: an 11-inch iPad on its side** (owner, 25 Dec 2026). Design and check there first (1180×820, touch, `IPAD` in `tests/browser.js`), then phone.
- **Hosting:** the Cloudflare Worker serves the static files next to `/api` at `https://app.budmintan.workers.dev/` (Worker `app`). The first address, `budmintan.budmintan.workers.dev`, is a small Worker that only forwards (`tools/old-address/`, deployed by hand). Cloudflare deploys from GitHub (Workers Builds): `main` goes to production, `claude/trusting-planck-pspwhr` to staging, so **merging to `main` puts it live**. `wrangler deploy` from a cloud session cannot upload the site files. Only files named in `.assetsignore` are public: add a new public file there. `_headers` holds the security policy: no inline script, no script from another site (`qrcode-generator` is `js/qrcode.js`). Pages opened on the old `kasidito.github.io/budmintan/` forward to the new address (`js/first.js`). No build step, no framework. Keep it plain HTML/CSS/JS. Run `npm run stamp` before committing any change to `css/` or `js/`: it stamps their links in `index.html` with `?v=<time>` so a phone never runs a new `app.js` against a cached old `algo.js` (that happened on 21 Oct 2026). A unit test checks every link carries the same stamp. A home-screen app may still hold an old `index.html`, so `checkUpdate()` in `app.js` fetches `index.html?check=<now>` with `cache: 'no-store'` on start and on every return to the foreground; if its stamp differs from the loaded one it reloads at `?v=<new stamp>` (a URL no cache has), once per stamp, never while an input has focus.
- **Stack migration** (owner's call, 25 Oct 2026): before any work on hosting, the database, sign-in, build tooling, TypeScript or Preact, read `docs/MIGRATION.md` and work only on its current phase. The "no build step, no framework" rule above holds until that file marks Phase 2 Done.
- **UI language is Thai.** Code, comments and docs are English.
- **No emojis anywhere in the UI.** Icons are inline SVG symbols in `index.html` (`<use href="#i-name">`).
- **Never auto-draw.** Saving a result empties the court. A court is only drawn when the admin presses สุ่มลงสนามนี้ / สุ่มลงสนามว่าง / สุ่มสนามนี้ใหม่. Redrawing and swapping never count a match.
- **Only courts with a result are counted.** A match is "done" only when the admin picks a winner and presses บันทึกผล.

## Matching rules (`js/algo.js`)

1. **Who plays next:** fewest finished matches this night (`base + played`), then longest waiting (`freeSince`), then a random number `p.qr` drawn when the player became free (check-in or result saved). Using a stored number keeps the on-screen queue and the draw identical. This order always wins; modes may only bend it inside the flex window.
2. **Rest one round** (`p.rest`, ขอพัก on the banner): the player is left out of `queueOrder`/`freeCount` and the next draw. The flag clears in `fill()` once a draw took someone who was not ahead of them (more matches, or same matches and free no earlier), so they sit out exactly once and come back at the front. Swapping them in by hand also clears it. Can be set for someone on court ("พักตาหน้า").
2b. **Late arrivals / re-check-in:** `base` is raised so they start level with the lowest active player.
2c. **Pair rules** (`pair_rules` table, `S.rules`, Players tab → คู่พิเศษ): `with` = always partners when both are here; if one is on court the other waits (`lineup().held`, chip tag รอคู่). `apart` = never on the same court. `lineup()` keeps a with-pair next to each other in the queue, `takeUnits()` never splits them, single-court draws skip apart conflicts, and multi-court draws add a 5000 cost for any broken rule. `nextFour()` is what the empty-court hint and the ลงต่อ tags show, so they always match the draw. Rules only apply when both players are checked in.
3. **Flex window** (`S.flex`, default 4): Competitive and Social courts may pick from the first `4*k + flex` people in the queue. Skipping someone costs 10, and skipping someone with fewer matches costs 30 per match of difference. Normal courts never use flex.
4. **Team split:** among the 3 possible pairings, minimise repeat partners (weight 3x) and repeat opponents, avoid the pairing just redrawn, and balance team MMR (`/30` normal, `/15` competitive and social).
5. **Modes:** Competitive adds `spread/5` (wants close ratings); Social subtracts `spread/12` (wants a mix).
6. Simulations: match-count spread is usually at most 2 during a night and occasionally 3 for a short time, because courts finish at different times (tested with a bound of 3). A hard guard stops modes from skipping anyone who is 2+ matches behind. Competitive narrows rating spread only modestly when the queue is short (e.g. 16 players / 3 courts); that's expected.

## Ratings (OpenSkill, shown as MMR)

- Start levels (`players.level`, `players.start_mmr`) are shown as the bird they start in (owner's choice): B ลูกเจี๊ยบ 1200, N นกกระจอก 1350, I นกพิราบ 1500, A เหยี่ยว 1650, P อินทรี 1800. ฟีนิกซ์ can only be earned. New names from a check-in get a level picker card on the people tab.
- **Bird ranks** (`A.BIRDS`, computed in `ratings()` as `RT.B`): ลูกเจี๊ยบ <1275, นกกระจอก 1275, นกพิราบ 1425, เหยี่ยว 1575, อินทรี 1725, ฟีนิกซ์ 1875. Up as soon as the floor is reached, down only after falling 40 below it (`stepBird`, `DROP`; was 25 until 22 Oct 2026). Each start level lands in its own bird. The owner weighed 7 and 10 ranks on 22 Oct 2026 and kept 6 (simulations: 6 ranks change about every 6 nights and match true skill ~60% of the time; more ranks mostly add unreachable top tiers or more flapping). Saving a result toasts rank changes. Illustrations are the owner's pictures in `img/birds/<bird>.webp` (192 px, UI) and `<bird>-512.webp` (rank card), cropped from the PNGs the owner sent on 25 Dec 2026 (the set of 22 Oct 2026 is kept in `design/birds-oct-2026/`); `bird()` renders an `<img>` and `birdSrc()` adds `?v=BIRD_V` (when the pictures change, bump it and the `?v=` in `js/live.js`).
- OpenSkill Weng-Lin Bradley-Terry for two teams, scaled so 1 OpenSkill point = 15 MMR: mu starts at the level MMR, sigma at 125 (`A.SIG0`), beta 62.5, tau 1.25. Team strength is the sum of the two players; each player's share of the change is their sigma² over the team's. A new player moves ~30 MMR per match, a settled one (sigma ~50) ~10. Social courts count half. `A.settled(RT, id)` = sigma < 105 (about 10 matches); below that the ranking shows นิ่ง N% (`A.certainty`). `winProb(RT, t)` uses the same model.
- Switched from Elo on 21 Oct 2026 before any real matches were played, so nothing needed converting.
- **Optional score** (`live.sc`, `done.sc` = [a, b]; `matches.score_a/score_b`): typing both scores picks the winner. The rating change is multiplied by `marginFactor(sc, pWin)`, judged against the expected result (changed 22 Oct 2026, DUPR-style): expected gap = 7.5 + 7.5 × (2·pWin − 1) points, factor = 1 + 0.25 × clamp((gap − expected)/7.5, −1, 1). An even game behaves as before (21–19 → 0.82, 21–6 → 1.25); a favourite crushing a weak pair gets ~1.1 and one scraping a win 0.75, so strong pairs do not inflate on weak ones. A score that disagrees with the picked winner is dropped on save.
- **Certainty and progress**: `A.certainty(sigma)` 0–100 % (0 at SIG0, 60 at SETTLED, 100 at 45); ranking shows นิ่ง N% below 60 and อีก N ถึง<next bird> (`A.nextBird`).
- **Weeks away** widen sigma (`A.idleSigma`: after 2 free weeks each week adds 14² variance, capped at SIG0). `applyIdle()` runs after loading past nights (`S.days[].date/players[].id`); `p.sigma` is reset from the database on every load so it never compounds, and `p.sigma0` keeps the stored value so a member who does not play tonight is carried forward unchanged.
- Ratings are always **recomputed by replaying tonight's matches** from `start` plus manual edits (`S.adj`, applied before match index `at`). Never store a running rating in state. Editing or deleting a past match must just change `S.done`.
- End day: `carryForward()` → `players.start_mmr` (mu), `players.start_sigma`, `career_games` (via `close_session`).

## State shape (`S`, version 4)

```js
{
  v: 4, sessionId, title,
  players: [{ id, name, active /* here tonight */, base, level: 'B'|'N'|'I'|'A'|'P', start /* mu */, sigma, games, freeSince, qr, rest, aliases, pending /* added offline, negative id */ }],
  courts:  [{ mode: 'normal'|'competitive'|'social' }],
  live:    [null | { t: [[a,b],[c,d]], w: null|0|1, sc?: [a,b], at }],   // one slot per court; sc = optional score
  done:    [{ t, w, mode, court, at, end }],                  // finished matches, in order
  adj:     [{ at, id, to }],                                   // manual MMR edits
  rules:   [{ id, a, b, kind: 'with'|'apart' }],              // club pair rules, loaded from pair_rules
  days:    [...],                                              // past nights, loaded from DB, never synced
  flex,
  share,                                                       // live-view token
  sync: { rev, tried: [], base: [] }                           // this device only, never sent: see Sync
}
```

## Sync (`js/app.js`, `js/db.js`)

- **A night (session) opens lazily**: signing in does not create one. The first change that belongs to a night (check-in, draw, result, MMR edit) creates it in `runSync` (`openOrCreateSession`; on unique-violation it joins the open night). End day leaves no open night. An open night from an earlier date that was never used is re-dated on sign-in.
- Every change: `changed()` → write local cache (`bmm-cache-<userId>-<clubId>`, flag `dirty`; the last club is remembered in `bmm-club-<userId>`) → debounce 1.2 s → `POST …/sync`.
- Sync stores the night's players, matches, edits and the `state` snapshot in one batch, writing only rows that changed. `S.sync.rev` is the version this device last saw; every try has a new `save_id`, kept in `S.sync.tried` and in the state (`state.save`), so a save whose answer was lost is recognised as our own.
- What is on its way still counts as unsaved in the cache (`sync.sending`), so a result survives the app being closed before the answer comes.
- Failure: keep `dirty`, retry every 10 s and on `online`. The header pill shows the status; tapping it retries.
- Boot: an unsynced local cache for the same session beats the server snapshot.
- **Another device got there first** (`startMerge`, `js/merge.js`, screens approved 25 Dec 2026): on `CONFLICT` the newer night is taken, on `P0002` (night closed) the app reloads the club. Results that exist only on this device (`Merge.onlyHere`: not there, and not in `S.sync.base`, so a match deleted elsewhere stays deleted) are offered with checkboxes; a likely duplicate (same four people within 20 minutes) starts unticked. Nothing is sent and the cache is not overwritten until the admin answers. With nothing missing it only shows a toast. Never resend a closed night's matches: that double-counted them and reverted MMR.
- Before opening a night, `Merge.catchUp` takes the stored rating of anyone who has played more games than this device knows about.
- **Adding members offline**: a new name that cannot be inserted because the network is down becomes a local member with a temporary negative id (`pending`). `runSync` first calls `flushPending()`, which inserts them (or matches an existing name on unique-violation) and renumbers them everywhere with `A.remapId`. Removing members still needs to be online. Level changes are also written straight to `players` so they stick before a night is open.
- **Check-in names**: `A.matchName` treats the same name or a saved alias (`players.aliases`) as the member, and only suggests near spellings (no spaces/dots/tone marks, edit distance 1–2, prefix) for the admin to confirm (`ui.nameAsk`). Answering ใช่ saves the spelling as an alias. A numbered post (`A.isRoster`) is the whole list (owner's choice, 21 Oct 2026): pasting it checks in everyone in it and unchecks everyone else, except people on court and near-spelling candidates still waiting for an answer. The removal is one undo step (taken after new members are inserted, so undo never drops a saved member). A plain list only adds.
- **Clubs**: Settings → ก๊วน can rename, switch, create, leave (`leave_club`, not the last admin, not your only club) and delete (`delete_club`, type the name; removes its nights and members).
- **Summary**: ส่งไป LINE uses `navigator.share` (falls back to the clipboard) with plain text from `dayText()`. ทุกคืน loads every match of the club (`DB.loadAllStats`, 10 nights a page) and computes per-member nights, games, win %, MMR trail, best partner, toughest opponent and longest streak. รายเดือน (`viewMonth`) uses the same data: `A.monthStats` (MMR change = first `rating_before` in the month → last `rating_after`), `A.monthAwards` (พัฒนาสูงสุด needs 3+ games, อัตราชนะ 5+), month recap text `monthText()`. ทุกคืน also has เจอกัน (`A.headToHead`: as partners and as opponents) and a personal rank card per member (`makeCard`: a 1080×1350 PNG drawn on a canvas with the bird emblem, fixed colours in `CARD`; shared with `navigator.share({files})` from the preview, or downloaded).
- `<details>` remember only the admin's own taps (`det(key)`, reset when switching club), so a confirm tap that re-renders does not close a section.
- **เริ่มเกมใหม่** (Settings → จบคืน, `A.resetGame`) clears tonight only: matches, MMR edits, courts, queue state. `p.start`/`p.sigma`/`p.games` (carried from earlier nights) are untouched, so MMR returns to where the night began (owner asked, 21 Oct 2026). Resetting everyone to their level is the separate rank-tab action (`rank-reset`, adds `S.adj` edits).
- **Courtside basics (22 Oct 2026)**: Screen Wake Lock on the first tap and on every return to the front (Settings → หน้าตา → จอไม่ดับระหว่างเล่น, `bmm-wake`); the sync pill reads บันทึก HH:MM after a save (`ui.lastSaved`); undo toasts stay 10 s; a court playing `LONG_MIN` (20) minutes gets `.court.long` + `.badge.warn` and the banner names the longest court (`longestText`), all updated by the clock tick; queue chips say "N เกม · รอ M น.".
- **Tap targets**: every control is at least 44 px (block "tap targets" at the end of `app.css`); `.modechip` and `label.sw` keep a small look with an invisible 44 px ring (`::after`, `z-index:-1`). `tests/a11y.js` (in `npm run e2e`) runs axe-core colour-contrast and target-size plus the 44 px rule on every tab, phone light/dark and iPad.
- **Attendance** (สรุป → ทุกคืน): `A.attendance(data, today)` gives each member's last night, days away and a weekly streak that forgives one missed week; the card หายไปนาน lists members not checked in tonight who have been away 21+ days, and rows show มาติด N สัปดาห์.
- **Players' live view** (สนาม → ให้ผู้เล่นดูคิว): `S.share` is a random 16-char token kept in the night's state; after every successful sync `pushLive()` writes `liveView()` (trimmed: names, bird index, games, wait, courts, next four) and the token to `sessions.live` / `sessions.share_token` (`DB.setLive`). `live.html` + `js/live.js` ask `POST /api/live` (open nights only, returns only club, title, live) every 15 s while visible. เปลี่ยนลิงก์ makes a new token (old link dies), ปิดลิงก์ clears it, End day drops it. The QR is drawn by `js/qrcode.js` (qrcode-generator 1.4.4, unchanged), loaded on first use.
- **Two admin devices** follow each other: `DB.watchNights` asks every 8 s while the page is visible, and at once on return, whether the night has a newer `rev`. `onRemoteNight` never overwrites unsaved local changes (those go up next, see Another device got there first), reloads the club if the night was closed elsewhere, and clears the undo stack after adopting.
- Courts-tab clocks tick every 30 s by updating `[data-tick]` texts in place (`courtAge`, `waitText`, `hmSince`), never a full render, so a tap that lands during the update still hits its button.
- **Error log** (22 Oct 2026, owner's spec): `logError(kind, message, detail)` in `app.js` catches `window` errors, unhandled rejections and refused saves (`runSync`, not network failures) and writes `client_logs` (`DB.log`): time, club, kind, message, stack, tab, app version (`myStamp()`), device (UA, home-screen or browser, screen size). `scrub()` cuts out every member name/alias, emails and Postgres `Key (…)=(…)` details first. Same message at most once per 10 min, at most 20 sent per page load; the last 20 stay in localStorage `bmm-logs` and unsent ones go after the next good save. No outside service (no Sentry). Settings → ข้อมูลและขั้นสูง → รายงานปัญหา shares `reportText()` (version, sync state, counts, the last 20 errors, no names) and adds a `report` row. Read them with `select * from client_logs order by created_at desc`.
- **Undo** is an in-memory stack of state snapshots (`ui.undos`, max 30), pushed by `toast(msg, snapshot)`. Undo keeps the current `sessionId`, `title` and `days`. Cleared on End day.
- **Edit a member**: pencil on the member row opens name + MMR. The name is written straight to `players` (unique, needs online); the MMR becomes a normal `S.adj` edit (undoable).
- **Other admins**: Settings → ผู้ดูแลก๊วน. Inviting gives a single-use link (`#invite=<token>`, 7 days) and ส่งลิงก์ตั้งรหัส one that sets a password (`#password=<token>`, 24 hours); the admin sends it over LINE and it cannot be shown again. No emails, and nobody sets a password for someone else. The owner's own link comes from `tools/password-link.js`.
- **Password**: `keyFor` in `db.js` stretches it in the browser (PBKDF2, 600,000 rounds, salted with the email) and only the result is sent. Changing the rounds or the salt makes every password invalid; `tests/app-server.js` uses the same numbers. The signed-in user is kept in `bmm-user` so the app opens offline. A 401 while saving shows the sign-in screen; unsaved changes stay on the device and go up after signing in.

## Old database (Supabase, paused)

`supabase/` is the old backend. Nothing uses it any more; it stays as the way back and for `npm run test:db`. Project ref `vhvlhuimelqsnglhayxs`. Never edit an applied migration.

## Backend (`worker/`, `d1/`)

- `players.name` is unique within a club, ignoring case. Removing a member sets `active = 0`; history is kept. One open night per club.
- Schema changes are a new file in `d1/migrations/`. Never edit an applied one.

- One Cloudflare Worker in strict TypeScript with no runtime dependency. `worker/index.ts` holds every route in three lists, and the list decides who may call it: `PUBLIC`, `USER`, `CLUB` (`requireClub` runs before the handler). A new `CLUB` route must also be added to `ROUTES` in `tests/api/access.test.js`; a test fails until it is.
- The database refuses rows that mix two clubs through its two-column foreign keys, even if a check in the code is forgotten.
- **A night has a version** (`sessions.rev`). `sync` and `close` send the `rev` they last saw and a `save_id` made once per save. Older `rev`: nothing is written, 409 `CONFLICT` with the current `rev`. Same `save_id` again: success, nothing written. Night closed: `P0002`.
- Error codes match what `app.js` already knows: `23505` duplicate, `P0002` night not open, `P0001` refused, `42501` not yours, `22023` bad input.
- Sign-in: the browser sends PBKDF2 of the password, the Worker stores an HMAC of that with a per-user salt and `AUTH_SECRET` (a Worker secret, never in the repo). Changing `AUTH_SECRET` makes every password invalid.
- Other admins come in through a single-use link (`club_invites`), never a password someone else chose. An invitation or reset link stops working when the admin who made it loses the right to make it (`LIVE_INVITE`, `LIVE_LINK` in `worker/auth.ts`); keep that check where the link is used.
- Logs hold the route pattern, status, time and rows written. Never log a name, email, address, token or full URL.
- Secret tokens go in the request body, never in a URL: Cloudflare adds the request's URL to every log line.
- Lists of past nights (`days`, `nights`) give at most 10 nights a page, with `next` to pass as `after`: Workers Free allows 10 ms of CPU per request.
- Staging: `budmintan-staging.budmintan.workers.dev`, test data only, in the Cloudflare account named Budmintan. Never put test data in production. Restore a database: `npx wrangler d1 time-travel restore DB --bookmark <b>` (7 days back; rehearsed on staging 25 Dec 2026, 3 seconds).
- **Daily copy** (owner's choice, 25 Dec 2026): a cron from 03:17 to 03:59 Bangkok copies the database into `budmintan-backup` (`worker/backup.ts`), a few parts each minute to stay under 10 ms of CPU; 30 days and 12 months are kept. A new table must be named in `worker/backup-tables.json`, as kept or left out; a test fails until it is. Only `backup.ts` may use the `BACKUP` binding. Checking and restoring: `docs/BACKUP.md`.
- In a query on a night's rows write `+club_id = ?`: without the +, SQLite takes the club index and reads every match the club ever played.

## Commands

```bash
npm test          # tests/algo.test.js + tests/merge.test.js + tests/import.test.js
npm run e2e       # Playwright: tests/smoke.js (iPad evening) + tests/flows.js (phone and iPad evening, undo, admins, clubs, password, courtside basics) + tests/devices.js (two devices, offline, conflicts) + tests/a11y.js (axe + 44 px), against the real Worker on a local D1 (tests/app-server.js). The long ones run their parts at the same time (tests/parts.js). Playwright is pinned to 1.56.1; every UI suite opens the browser through tests/browser.js, which uses /opt/pw-browsers/chromium when it exists.
npm run explore   # seeded random long run with invariant checks (phone/iPad, light/dark)
npm run test:db   # old Supabase: all migrations in PGlite + per-user permission checks (tests/db/permissions.sql)
npm run test:api  # the real Worker on a local D1 (tests/api): sign-in, permissions, sync, what is public
npm run typecheck # wrangler types + tsc for worker/
npm run uat       # walks docs/UAT.md and prints PASS / FAIL / MANUAL per line (results kept in docs/UAT-results.md)
```

CI (`.github/workflows/ci.yml`) runs all of these, `npm audit` and CodeQL on every pull request. Actions are pinned to a commit SHA.

## Skills

In `.claude/skills/`; sources and local changes in `THIRD_PARTY.md` there. When two disagree: this file, then Superpowers (planning, TDD, debugging, review), then the skills below.

| Job | Skill |
|---|---|
| Prove a change works | `verify-budmintan` |
| Before changing `db.js`, the schema, sync or `S` | `blast-radius` |
| Sign-in, API, permissions | `security-and-hardening` |
| CI, logs, going live | `ci-cd-and-automation`, `observability-and-instrumentation`, `shipping-and-launch` |
| Review or refine a screen | `impeccable` (no visible change during a migration phase) |
| Module design | `codebase-design` |
| Writing this file, a skill or agent docs | `writing-for-agents` |
| Only when the owner types it | `/in-your-own-words`, `/reframe`, `/sharpen`, `/grill-me`, `/improve-codebase-architecture`, `/retro`, `/correct` |

## Style

- Colours come from CSS tokens on `:root` with dark-mode overrides. Never hard-code colours in components.
- Layout breakpoints: 700px (tablet: courts side by side, banner facts in one row), 760px (two-column tabs), 1000px (landscape: one-row header, no bottom dock).
- Settings: grouped cards (`.sgroup` > `.ghead` + `.scard` of `.srow` rows) in two fixed columns (`.scol`) from 760px, one column below. Never use CSS columns there: expanding a section must not move cards between columns.
- Courts tab banner (`.board`): matches done, play time, games per person (fairness), here tonight, then **พักตานี้** chips = the queue in order (first 4 tagged ลงต่อ; tap to swap). There is no separate queue panel any more.
- Rank rows use `.podium`, not `.top` (`.top` is the header).
- Look is design C "sports club app" (chosen Oct 2026): font Prompt, navy ink `--accent`, lime `--hi`. Light: pale page, white cards, navy gradient `--banner` (`.board`, `.strip`, `.hero`) and `--panel` (court) with white team cards. Dark: navy surfaces. Owner asked for **no stripes anywhere**.
- App name shown in the UI is **Budmintan** (header, login, home-screen name).
- App icon: the owner's picture of a chick in a shuttlecock (25 Dec 2026), original in `design/icon-chick.png`; the icon is made from `design/icon-chick-roomy.png`, the same picture at 86% with the navy carried on around it (owner's wish: more space). To change it, resize to `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png` (square, no transparency, no rounded corners) and raise `?v=` in `index.html`, `live.html` and `manifest.webmanifest`. The green icon before it is kept in `design/icon-green/` (owner's wish).
- Theme: Settings → สีของแอป (auto / light / dark), stored per device in localStorage `bmm-theme`, applied by `js/first.js` as `html[data-theme]`. The header sun/moon button (`#themeBtn`, between undo and settings) flips light/dark directly.
- Board mode (big text, hidden buttons) was removed on 22 Oct 2026 at the owner's request: without live sync between devices it had no use. An old `S.board` in a stored state is ignored.
- Phone and tablet portrait: the menu (`.tabs`) is a floating pill fixed at the bottom; the courts dock sits above it. From 1000px the menu moves into the header.
- Court: header row (name, mode chip, time, `.redraw` สุ่มใหม่), then the `.match` panel: two `.team` cards split by the net with a lime VS; each team card has its own `.won` (ทีมนี้ชนะ) button, as in the owner's light mockup. บันทึกผล appears under the panel once a winner is picked.
