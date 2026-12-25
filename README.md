# Budmintan (จัดคู่ก๊วนแบด)

A web app for running a badminton club night. The admin checks players in, the app draws doubles matches court by court so everyone plays a similar number of games, results go into an MMR ranking, and every match is saved to a Cloudflare D1 database.

Built for one admin on an iPad or phone at the court. Players do not log in.

## What it does

- **Check-in**: paste the LINE sign-up post as it is ("พุธ … 3 สนาม / 1. ชิน 2. โฟล์ค …"). Existing members are checked in, new names are added, and the court count is taken from "N สนาม" if play hasn't started. Names spelled close to an existing member are asked about ("ใช่คนเดิมไหม") and the spelling is remembered. New members can be added offline; they are saved when the connection is back.
- **Fair rotation**: whoever has played the fewest matches goes on next; ties go to whoever has waited longest. Late arrivals start level with the person who has played least.
- **Court by court**: each court is drawn, played and saved on its own. Saving a result leaves the court empty until the admin draws it again. Nothing is drawn automatically.
- **Manual swap**: tap a player, then tap another player on any court or in the queue to swap them.
- **Court modes**: Normal, Competitive (close ratings) and Social (strong and new players mixed, half MMR weight), set per court.
- **MMR**: OpenSkill (Weng-Lin) on an MMR-like scale, with uncertainty per player. Five starting levels (1200–1800). Six bird ranks from ลูกเจี๊ยบ to ฟีนิกซ์.
- **History**: fix or delete any of tonight's results and ratings recalculate. "End day" closes the night and carries MMR forward.
- **Undo**: every draw, save, swap, reset and MMR edit can be undone step by step from the header, for the whole night.
- **Next up**: the first empty court shows the 4 people the next draw will take.
- **LINE summary**: one tap shares tonight's (or any past night's) ranking, rank-ups and games per person through the phone's share sheet.
- **All-time stats**: nights, games, win rate, MMR graph, best partner, toughest opponent and longest win streak per member.
- **Clubs**: separate ก๊วน with their own members, nights and admins.
- **Backups**: Settings → ดาวน์โหลดข้อมูลทั้งหมด saves every table as a JSON file.
- **Admins by link**: invite an admin, or send one a link that sets a new password, over LINE. No emails are sent.
- **Two devices**: they follow each other every few seconds. If both saved results while one was offline, the app shows the ones missing and keeps every match once.
- **Works offline**: every change is kept on the device and saved to the server as soon as the connection is back. The header shows the save status.
- **iPad layouts** for portrait and landscape; a sun/moon button in the header switches light and dark.

## Using it

1. Open the app link and sign in with the admin email and password.
2. **ผู้เล่น (Players)**: paste tonight's LINE post and press เช็กอิน / เพิ่ม. Set each new player's level.
3. **สนาม (Courts)**: press สุ่มลงสนามว่าง to fill the courts.
4. When a match ends: tap ทีมนี้ชนะ on the winning team, then บันทึกผล. Draw that court again when you're ready.
5. At the end of the night: gear icon, then จบเกมวันนี้และเก็บสถิติ (tap twice to confirm).

The header pill shows บันทึกแล้ว (saved), รอบันทึก / กำลังบันทึก (saving), or a warning if saving failed. Tap the warning to retry. Don't clear the browser's data while it shows a warning.

## Project layout

```
index.html            page shell, icon sprite, script tags
css/app.css           all styles (light/dark tokens, phone and iPad layouts)
worker/               the API, one Cloudflare Worker in TypeScript
d1/migrations/        database schema, in the order applied
js/algo.js            matching, MMR and parsing rules — pure functions, unit tested
js/merge.js           what to keep when two devices saved the same night
js/db.js              calls to the API
js/app.js             UI, local cache, background sync
supabase/             the old backend, kept as the way back
tests/                unit, API and end-to-end tests, the last two on the real Worker with a local D1
docs/UAT.md           user acceptance test checklist
CLAUDE.md             decisions and conventions for anyone (or any AI) changing the code
```

No build step. The files are served as they are.

## Setup

One Cloudflare Worker serves both the static files and `/api`, with its data in D1. Account **Budmintan**; free plan.

1. `npm ci --ignore-scripts`, then set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
2. Database: `npx wrangler d1 migrations apply DB --env staging --remote`.
3. Secret, once per Worker: `npx wrangler secret put AUTH_SECRET --env staging` (32 random bytes). Changing it later makes every password invalid.
4. Deploy: Cloudflare does it from GitHub (Workers Builds). `main` goes to production, the working branch to staging. By hand: `npx wrangler deploy --env staging`; without `--env staging` it is production.
5. First admin: add the `users`, `clubs` and `club_admins` rows, then `node tools/password-link.js <email> --env=staging` prints a single-use link that sets the password. After that admins invite each other from Settings → ผู้ดูแลก๊วน.

Only the files named in `.assetsignore` are public. The old Supabase project (`supabase/`) is **paused and must not be deleted**: it is the last copy of the data as it was before the move on 25 Dec 2026.

## Tests

```bash
npm test              # unit tests: js/algo.js and js/merge.js (Node 22)
npm run e2e           # UI runs against the real Worker on a local D1 (needs Playwright + Chromium)
                      #   tests/smoke.js  main evening on iPad landscape
                      #   tests/flows.js  phone and iPad evening, undo, reset, import, admins, clubs, non-admin
                      #   tests/devices.js  two devices, offline and conflicts
                      #   tests/a11y.js   contrast and 44 px targets on every screen
npm run explore       # seeded random long run (phone + iPad, light + dark) with invariant checks: node tests/explore.js [seed] [steps]
npm run test:api      # the API: sign-in, permissions, sync, what is public
npm run test:db       # the old Supabase schema: replays every migration in PGlite and checks what each kind of user can read and write
npm run uat           # walks docs/UAT.md
```

GitHub Actions runs all of these on every pull request (`.github/workflows/ci.yml`).

## Data model

| Table | Holds |
|---|---|
| `clubs` | ก๊วน; every player and night belongs to one |
| `club_admins` | who runs which club |
| `players` | members of a club, level, MMR carried into the next night, career match count |
| `sessions` | one row per club night; `state` is the live snapshot used to resume |
| `session_players` | who was checked in that night |
| `matches` | finished matches in order, court, mode, teams, winner |
| `match_players` | each player's MMR before and after every match |
| `rating_adjustments` | manual MMR edits |

`sync_session()` rewrites one open night's rows in a single transaction, so fixing an old result, deleting a match or undoing is always consistent. `close_session()` ends the night and stores each player's carried MMR.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md).
