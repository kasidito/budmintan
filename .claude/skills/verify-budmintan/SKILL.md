---
name: verify-budmintan
description: Run the real Budmintan app and prove a change works. Use before saying a change is done, before a commit or pull request that touches js/, css/, index.html, live.html or the database, and when asked for screenshots of the app.
---

# Verify Budmintan

The real Worker serves the app on a local D1 (`tests/app-server.js`). Nothing here touches staging or production. Every script picks its own free port, so runs can go side by side.

## Setup

`npm ci --ignore-scripts` once. Chromium comes from `/opt/pw-browsers` in the cloud sandbox and from `npx playwright install chromium` elsewhere; `tests/browser.js` picks the right one.

## See it

```bash
node .claude/skills/verify-budmintan/scripts/shots.js <outDir> [--only=phone-light,ipad-dark]
```

Signs in, checks in ten people, draws two courts, saves one result, checks that the result reached the database, then takes a screenshot of every tab. Names are `phone`, `ipad` and `ipad-land`, each `-light` or `-dark`. **Open the pictures and look at them**; a passing run does not judge the look. These are full-page pictures, so the fixed dock and toast sit where the first screen ends, not over the page's end. Put `<outDir>` outside the repo and send the owner the ones that show the change.

For a state it does not reach, copy the script to a scratch folder and drive on from there. `tests/flows.js` has working selectors for almost every action. Click through the UI as the admin would; read `await app.db()` to confirm what was stored, and use `context.setOffline(true)` to cut the connection.

## Test it

| Change | Run |
|---|---|
| `js/algo.js` | `npm test`, then `npm run explore` |
| `js/app.js`, `css/`, `index.html` | `npm run e2e`, then `npm run explore` |
| `js/db.js`, `S` shape, sync | everything, and the `blast-radius` skill first |
| `worker/`, `d1/`, `_headers`, `.assetsignore` | `npm run typecheck`, `npm run test:api`, then `npm run e2e` |
| `live.html`, `js/live.js` | `npm run flows` |
| Before a pull request | everything, plus `npm run uat` |

After any change to `css/` or `js/`: `npm run stamp`, then `npm test` (one test checks the stamp).

`flows`, `devices`, `a11y` and `explore` already run their parts side by side (`tests/parts.js`; `PART=2` runs one), each suite in under a minute. Run those one after another: two at once overload four cores.

## Feature map

| Tab | Selector | What must keep working |
|---|---|---|
| สนาม | `[data-tab=play]` | Draw one court or all empty ones, pick a winner, optional score, save empties the court, swap by tapping two people, ขอพัก, live-view QR |
| ผู้เล่น | `[data-tab=people]` | Paste a LINE post, "same person?" question, level picker, pair rules, edit name and MMR |
| อันดับ | `[data-tab=rank]` | Bird ranks, certainty, MMR edits, reset |
| สรุป | `[data-tab=sum]` | Tonight's results, flip or delete one, LINE text, all nights, by month, rank card |
| ตั้งค่า | `#setBtn` | End the night, club, admins, theme, backup, error report |
| Header | `#syncPill`, `#undoBtn`, `#themeBtn` | Save status and retry, undo, light and dark |
| Players' page | `live.html#<token>` | First names, birds, courts, next four, queue; never MMR |

## Look for

- Phone 390 px: nothing scrolls sideways, the dock does not cover the last card, long Thai names stay inside their card.
- **iPad 11-inch on its side (1180×820) is the owner's main device: look at it first.** Courts side by side in portrait; one-row header and no dock in landscape.
- Dark mode: text stays readable on courts, chips and toasts.

## What this cannot prove

Real iPhone or iPad Safari, the home-screen app, screen wake lock, the LINE share sheet, two physical devices, and the real database. Say so in the report and ask the owner to check the ones the change touches.
