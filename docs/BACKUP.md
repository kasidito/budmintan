# Backups

Every night from 03:17 (Bangkok) the Worker copies the database into a second one, `budmintan-backup` (`worker/backup.ts`, cron in `wrangler.jsonc`). It runs once a minute until 03:59 and copies a little each time, because Workers Free allows 10 ms of CPU a run; a copy counts only when it is complete. That is room for about 5 MB; when `list` shows a copy near that size, start the cron earlier. It keeps 30 days, and the first copy of each month for 12 months. Staging does the same into `budmintan-staging-backup`.

**In a copy:** members, ratings, nights, matches, pair rules, clubs, admins' emails, error log.
**Never in a copy:** passwords, sign-ins, password links, invitations, live-view links. After a restore every admin needs a new password link.
**Not covered:** both databases are in one Cloudflare account. If the account is lost, so are the copies. Settings → ดาวน์โหลดข้อมูลทั้งหมด gives a file to keep elsewhere.

For a mistake made in the last 7 days, D1 time travel is quicker and also brings back passwords: see Staging in `CLAUDE.md`.

## Is it working?

```bash
node tools/backup.js list                 # add --env=staging for the test site
```

Yesterday or today should be the last line. A failed run is an error line with `"job":"backup"` in the Worker's logs, and the older copies stay as they were.

## Restore

A copy goes into a new, empty database. The damaged one is left alone until the new one is checked. Ask the owner before step 4.

```bash
npx wrangler d1 create budmintan-2                                   # 1. a new database; note its id
#    put its name and id in wrangler.jsonc as DB (top level), do not push yet
npx wrangler d1 migrations apply DB --remote                         # 2. the tables
node tools/backup.js sql 2026-12-26 /tmp/restore.sql                 # 3. the rows; the file holds names and emails: delete it after
npx wrangler d1 execute DB --remote --file /tmp/restore.sql
node tools/backup.js check 2026-12-26 budmintan-2                    #    must say: every value is the same
#    4. merge the wrangler.jsonc change to main, then make a link for each admin with tools/password-link.js
```

To bring back only one club or one night, load the copy the same way and move those rows by hand.
