/* The daily copy of the database, made by the cron in wrangler.jsonc into a second database (BACKUP, d1/backup/).
   SQLite turns the rows into SQL values itself, so a copy costs the Worker little CPU and loses no digits.
   backup-tables.json lists what is copied, in an order the foreign keys accept, and what never is: passwords, sign-ins,
   links. After a restore every admin needs a new password link. tools/backup.js lists and restores copies.
   Workers Free gives a run 10 ms of CPU, so the cron runs every minute for a while and each run copies a little: a page of
   any table is at most about 80 KB (the page sizes in backup-tables.json). A day is listed in `days` only once it is complete. */
import source from './backup-tables.json';

const KEEP_DAYS = 30, KEEP_MONTHS = 12, PAGES_A_RUN = 2;
type Kept = { key: string; page: number; hidden?: string[] };
const KEPT = Object.entries(source.kept as Record<string, Kept>);

interface Made { day: string; done: boolean; parts: number; rows: number; size: number }

export async function backup(env: Env, at: Date): Promise<Made> {
  const db = env.DB, to = env.BACKUP, day = new Date(at.getTime() + 7 * 3600e3).toISOString().slice(0, 10);     // the date in Bangkok
  const [ready, begun, have] = await to.batch<Record<string, string | number>>([
    to.prepare('select day from days where day = ?').bind(day),
    to.prepare('select mark from started where day = ?').bind(day),
    to.prepare('select tbl, part, row_count from copies where day = ?').bind(day),
  ]);
  if (ready!.results.length) return { day, done: true, parts: 0, rows: 0, size: 0 };

  // What the database looks like now: the rows in each table, and what goes up when a night or a member is changed.
  const look = db.prepare(`select json_array(${KEPT.map(([t]) => `(select count(*) from ${t})`).join(', ')}, (select sum(rev) from sessions), (select max(updated_at) from players)) as mark`);
  const [now, ...columns] = await db.batch<{ mark: string; cols: string }>([look, ...KEPT.map(([t, k]) => db.prepare(
    `select json_group_array(name) as cols from pragma_table_info('${t}') where name not in (select value from json_each(?))`,
  ).bind(JSON.stringify(k.hidden ?? [])))]);
  const mark = now!.results[0]!.mark, counts = (JSON.parse(mark) as number[]).slice(0, KEPT.length), goOn = begun!.results[0]?.mark === mark;
  const old = goOn ? have!.results : [], there = new Set(old.map((c) => `${c.tbl}/${c.part}`));

  const all = KEPT.flatMap(([t, k], i) => Array.from({ length: Math.max(1, Math.ceil(counts[i]! / k.page)) }, (_, part) => ({
    t, k, part, cols: columns[i]!.results[0]!.cols, share: Math.min(1, Math.max(0, counts[i]! - part * k.page) / k.page),
  })));
  const todo = all.filter((p) => !there.has(`${p.t}/${p.part}`)), turn: typeof todo = [];
  for (let load = 0; turn.length < todo.length; ) {
    const next = todo[turn.length]!; load += next.share;
    if (turn.length && load > PAGES_A_RUN) break;
    turn.push(next);
  }

  const got = await db.batch<{ n: number; data: string; mark: string }>([...turn.map(({ t, k, part, cols }) => {
    const row = (JSON.parse(cols) as string[]).map((c) => `quote("${c}")`).join(" || ', ' || ");
    return db.prepare(`select count(*) as n, json_group_array('(' || ${row} || ')') as data from (select * from ${t} order by ${k.key} limit ${k.page} offset ${part * k.page})`);
  }), look]);
  if (got.pop()!.results[0]!.mark !== mark) return { day, done: false, parts: 0, rows: 0, size: 0 };     // changed just now: the next run begins again
  const parts = got.map((r) => r.results[0]!), rows = parts.reduce((s, p) => s + p.n, 0), done = turn.length === todo.length;
  const total = counts.reduce((s, n) => s + n, 0), copied = old.reduce((s, c) => s + Number(c.row_count), rows);
  if (done && copied !== total) throw new Error(`copied ${copied} of ${total} rows`);

  await to.batch([
    ...(goOn ? [] : [to.prepare('delete from copies where day = ?').bind(day), to.prepare('insert or replace into started (day, mark) values (?, ?)').bind(day, mark)]),
    ...turn.map((p, i) => to.prepare('insert into copies (day, tbl, part, cols, row_count, data) values (?, ?, ?, ?, ?, ?)').bind(day, p.t, p.part, p.cols, parts[i]!.n, parts[i]!.data)),
    ...(done ? [
      to.prepare('insert into days (day, made_at, row_count) values (?, ?, ?)').bind(day, new Date().toISOString(), total),
      to.prepare(`delete from days where day < date(?1, '-${KEEP_DAYS} days')
        and not (day >= date(?1, '-${KEEP_MONTHS} months') and day in (select min(day) from days group by substr(day, 1, 7)))`).bind(day),
      to.prepare('delete from copies where day not in (select day from days)'),
      to.prepare('delete from started'),
    ] : []),
  ]);
  return { day, done, parts: turn.length, rows, size: parts.reduce((s, p) => s + p.data.length, 0) };
}
