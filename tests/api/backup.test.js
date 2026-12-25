// The daily copy: complete, without secrets, kept for the agreed time, and good enough to rebuild the database from.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, reset, server, sql, all, one, client, night, match } from './helpers.js';
import tool from '../../tools/backup.js';
import source from '../../worker/backup-tables.json' with { type: 'json' };

let copy;
before(start); after(stop);
beforeEach(async () => { await reset(); const w = server.getWorker(); await w.applyD1Migrations('BACKUP'); copy = (await w.getEnv()).BACKUP; });
const once = async (at) => (await server.getWorker().scheduled({ cron: '17-59 20 * * *', scheduledTime: new Date(at) })).outcome;
/* a whole night of runs, one a minute; how many it took */
async function run(at = '2026-12-25T20:17:00Z') {
  const day = new Date(Date.parse(at) + 7 * 3600e3).toISOString().slice(0, 10);
  for (let i = 0; i < 43; i++) { assert.equal(await once(new Date(Date.parse(at) + i * 60e3)), 'ok'); if ((await days()).includes(day)) return i + 1; }
  throw new Error('not complete after 43 runs');
}
const addMembers = (n) => sql(`insert into players (club_id, name, name_key) with recursive n(i) as (select 1 union all select i + 1 from n where i < ${n}) select 1, 'p' || i, 'p' || i from n`).run();
const copies = async (day) => (await copy.prepare('select * from copies where day = ? order by tbl, part').bind(day).all()).results;
const days = async () => (await copy.prepare('select day from days order by day').all()).results.map(r => r.day);
const tables = Object.keys(source.kept);
const everything = async () => Object.fromEntries(await Promise.all(tables.map(async t => [t, await all(`select * from ${t} order by ${source.kept[t].key}`)])));

async function aNight() {
  const c = await client('owner');
  const s = (await c.post('/clubs/1/sessions', { title: "คืน 'พิเศษ'\nบรรทัดสอง", played_on: '2026-12-25', court_modes: ['normal'], flex: 4 })).body;
  const id = s.id ?? s.session?.id ?? (await one("select id from sessions where status = 'open'")).id, rev = (await one('select rev from sessions where id = ?', id)).rev;
  const m = match(1); m.players[0].before = 1500.1234567890123; m.players[0].after = 1515.0000000000002;
  const r = await c.post(`/clubs/1/sessions/${id}/sync`, { ...night({ matches: [m, match(2, [1, 3], [2, 4], 1)], adjustments: [{ id: 1, at: 1, to: 1600 }] }), rev, save_id: 'save-0000000000000001' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await sql("insert into pair_rules (club_id, a, b, kind) values (1, 1, 2, 'with')").run();
  await sql("insert into client_logs (club_id, kind, message) values (1, 'error', 'it''s')").run();
  await sql("update sessions set share_token = 'secret-share-token-1', live = '{}' where id = ?", id).run();
  return id;
}

test('every table is either copied or named as left out', async () => {
  const there = (await all("select name from sqlite_master where type = 'table'")).map(r => r.name).filter(n => !/^(_cf_|sqlite_|d1_)/.test(n));
  assert.deepEqual([...tables, ...source.left_out].sort(), there.sort());
});
test('a copy rebuilds the database value for value', async () => {
  await aNight();
  const was = await everything();
  for (const t of tables) assert.ok(was[t].length, t + ' has a row to test with');
  await run();
  assert.deepEqual(await days(), ['2026-12-26']);                       // 20:17 UTC is the next morning in Bangkok
  const text = tool.toSql(await copies('2026-12-26'));
  await reset();
  for (const t of tables.toReversed()) await sql(`delete from ${t}`).run();
  for (const s of tool.statements(text)) await sql(s).run();
  const now = await everything(), hidden = r => { for (const c of ['pw_salt', 'pw_hash', 'live', 'share_token']) if (c in r) r[c] = null; return r; };
  for (const t of tables) assert.deepEqual(now[t], was[t].map(hidden), t);
});
test('passwords, sign-ins and links are not in a copy', async () => {
  await aNight(); await run();
  const u = await one("select pw_salt, pw_hash from users where id = 'owner'"), text = JSON.stringify(await copies('2026-12-26'));
  assert.ok(u.pw_hash); for (const s of [u.pw_salt, u.pw_hash, 'secret-share-token-1', 'pw_hash']) assert.ok(!text.includes(s));
});
test('a big table is copied in parts and nothing is lost between them', async () => {
  await addMembers(2300);
  assert.ok(await run() > 2);
  const parts = (await copies('2026-12-26')).filter(r => r.tbl === 'players');
  assert.ok(parts.length > 1);
  assert.equal(new Set(parts.flatMap(p => JSON.parse(p.data))).size, 2308);
});
test('a small club is done in one run, and the runs after it change nothing', async () => {
  assert.equal(await run(), 1);
  const was = await copies('2026-12-26'); await addMembers(5); assert.equal(await once('2026-12-25T20:18:00Z'), 'ok');
  assert.deepEqual(await copies('2026-12-26'), was); assert.deepEqual(await days(), ['2026-12-26']);
});
test('a half-made copy is not listed; a change to the data begins it again', async () => {
  await addMembers(1500);
  await once('2026-12-25T20:17:00Z'); await once('2026-12-25T20:18:00Z');
  assert.deepEqual(await days(), []); assert.ok((await copies('2026-12-26')).length);
  await sql("update players set name = 'เปลี่ยนแล้ว', updated_at = '2099-01-01T00:00:00.000Z' where id = 1").run();
  await run('2026-12-25T20:19:00Z');
  const text = (await copies('2026-12-26')).filter(r => r.tbl === 'players').map(r => r.data).join('');
  assert.match(text, /เปลี่ยนแล้ว/); assert.equal((await copies('2026-12-26')).reduce((s, r) => s + r.row_count, 0), (await copy.prepare('select row_count from days').first()).row_count);
});
test('a run that fails half way is made good by the next one', async () => {
  await addMembers(1500); await once('2026-12-25T20:17:00Z');
  await copy.prepare('alter table copies rename to gone').run(); assert.notEqual(await once('2026-12-25T20:18:00Z'), 'ok');
  await copy.prepare('alter table gone rename to copies').run(); await run('2026-12-25T20:19:00Z');
  const parts = (await copies('2026-12-26')).filter(r => r.tbl === 'players');
  assert.equal(new Set(parts.flatMap(p => JSON.parse(p.data))).size, 1508);
});
test('keeps 30 days and the first copy of each of the last 12 months', async () => {
  for (let i = 430; i >= 1; i--) {
    const d = new Date(Date.UTC(2026, 11, 26) - i * 864e5).toISOString().slice(0, 10);
    await copy.batch([copy.prepare('insert into days values (?, ?, 0)').bind(d, d), copy.prepare("insert into copies values (?, 'clubs', 0, '[]', 0, '[]')").bind(d)]);
  }
  await run();
  const left = await days(), recent = left.filter(d => d >= '2026-11-26'), old = left.filter(d => d < '2026-11-26');
  assert.equal(recent.length, 31);
  assert.deepEqual(old, ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01']);
  assert.deepEqual([...new Set((await copy.prepare('select day from copies').all()).results.map(r => r.day))].sort(), left);
});
test('a copy that fails leaves the older ones alone and says so', async () => {
  await run('2026-12-24T20:17:00Z');
  await sql('drop table client_logs').run();
  assert.notEqual(await once('2026-12-25T20:17:00Z'), 'ok');
  assert.deepEqual(await days(), ['2026-12-25']);
});
