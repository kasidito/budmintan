/* The daily copy of the database, made by the cron in wrangler.jsonc into a second database (BACKUP, d1/backup/).
   SQLite turns the rows into SQL values itself, so a copy costs the Worker little CPU and loses no digits.
   backup-tables.json lists what is copied, in an order the foreign keys accept, and what never is: passwords, sign-ins,
   links. After a restore every admin needs a new password link. tools/backup.js lists and restores copies. */
import source from './backup-tables.json';

const KEEP_DAYS = 30, KEEP_MONTHS = 12;
type Kept = { key: string; page: number; hidden?: string[] };
const KEPT = Object.entries(source.kept as Record<string, Kept>);

export async function backup(env: Env, at: Date): Promise<{ day: string; rows: number; size: number }> {
  const db = env.DB, day = new Date(at.getTime() + 7 * 3600e3).toISOString().slice(0, 10);     // the date in Bangkok
  const look = await db.batch<{ cols: string; n: number }>(KEPT.map(([t, k]) => db.prepare(
    `select (select json_group_array(name) from pragma_table_info('${t}') where name not in (select value from json_each(?))) as cols, (select count(*) from ${t}) as n`,
  ).bind(JSON.stringify(k.hidden ?? []))));

  const plan = KEPT.flatMap(([t, k], i) => {
    const { cols, n } = look[i]!.results[0]!, row = (JSON.parse(cols) as string[]).map((c) => `quote("${c}")`).join(" || ', ' || ");
    return Array.from({ length: Math.max(1, Math.ceil(n / k.page)) }, (_, part) => ({
      t, part, cols, read: db.prepare(`select count(*) as n, json_group_array('(' || ${row} || ')') as data from (select * from ${t} order by ${k.key} limit ${k.page} offset ${part * k.page})`),
    }));
  });
  // One batch is one moment, so the rows and the count they are checked against belong together.
  const count = db.prepare(`select ${KEPT.map(([t]) => `(select count(*) from ${t})`).join(' + ')} as n, '' as data`);
  const got = (await db.batch<{ n: number; data: string }>([...plan.map((p) => p.read), count])).map((r) => r.results[0]!);
  const total = got.pop()!.n, rows = got.reduce((s, p) => s + p.n, 0);
  if (rows !== total) throw new Error(`copied ${rows} of ${total} rows`);

  const to = env.BACKUP;
  await to.batch([
    to.prepare('delete from copies where day = ?').bind(day),
    ...plan.map((p, i) => to.prepare('insert into copies (day, tbl, part, cols, row_count, data) values (?, ?, ?, ?, ?, ?)').bind(day, p.t, p.part, p.cols, got[i]!.n, got[i]!.data)),
    to.prepare('insert or replace into days (day, made_at, row_count) values (?, ?, ?)').bind(day, new Date().toISOString(), rows),
    to.prepare(`delete from days where day < date(?1, '-${KEEP_DAYS} days')
      and not (day >= date(?1, '-${KEEP_MONTHS} months') and day in (select min(day) from days group by substr(day, 1, 7)))`).bind(day),
    to.prepare('delete from copies where day not in (select day from days)'),
  ]);
  return { day, rows, size: got.reduce((s, p) => s + p.data.length, 0) };
}
