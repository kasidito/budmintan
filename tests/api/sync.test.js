import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { start, stop, reset, client, all, one, sql, night, match } from './helpers.js';

before(start); after(stop); beforeEach(reset);
let n = 0; const saveId = () => 'save-' + String(++n).padStart(12, '0');
const open = async (c, club = 1) => (await c.post(`/clubs/${club}/sessions`, { title: 'คืน', court_modes: ['normal', 'normal'], flex: 4 })).body;
const save = (c, s, body, id = saveId()) => c.post(`/clubs/1/sessions/${s.id}/sync`, { rev: s.rev, save_id: id, ...body });
const dump = async () => JSON.stringify(await Promise.all(['sessions', 'session_players', 'matches', 'match_players', 'rating_adjustments', 'players'].map((t) => all('select * from ' + t))));

test('a new night looks like the row the app knows', async () => {
  const s = await open(await client('owner'));
  assert.deepEqual([s.club_id, s.status, s.court_modes, s.court_count, s.flex, s.state, s.ended_at, s.rev], [1, 'open', ['normal', 'normal'], 2, 4, null, null, 1]);
  assert.match(s.played_on, /^\d{4}-\d\d-\d\d$/); assert.match(s.started_at, /Z$/);
  assert.equal('save_id' in s || 'share_token' in s, false);
});

test('two devices opening tonight at once: one night, the other is told 23505', async () => {
  const c = await client('owner');
  const body = { title: 't', court_modes: ['normal'], flex: 4 };
  const rs = await Promise.all([1, 2, 3].map(() => c.post('/clubs/1/sessions', body)));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.ok(rs.filter((r) => r.status === 409).every((r) => r.body.code === '23505'));
  assert.equal((await c.get('/clubs/1/sessions/open')).body.id, rs.find((r) => r.status === 200).body.id);
});

test('a save stores the whole night', async () => {
  const c = await client('owner'), s = await open(c);
  const r = await save(c, s, night({ state: { note: 'x' }, matches: [match(1), match(2, [1, 3], [2, 4], 1, { sc: [15, 21], mode: 'social' })], adjustments: [{ id: 3, at: 1, to: 1620 }] }));
  assert.equal(r.status, 200); assert.equal(r.body.rev, 2);
  const o = (await c.get('/clubs/1/sessions/open')).body;
  assert.deepEqual([o.state, o.court_modes, o.rev], [{ v: 4, note: 'x' }, ['normal', 'social'], 2]);
  assert.deepEqual((await all('select seq, mode, team_a, team_b, winner, score_a, score_b from matches')), [
    { seq: 1, mode: 'normal', team_a: '[1,2]', team_b: '[3,4]', winner: 0, score_a: null, score_b: null },
    { seq: 2, mode: 'social', team_a: '[1,3]', team_b: '[2,4]', winner: 1, score_a: 15, score_b: 21 }]);
  assert.equal((await all('select * from match_players')).length, 8);
  assert.deepEqual(await one('select player_id, at_seq, to_mmr from rating_adjustments'), { player_id: 3, at_seq: 1, to_mmr: 1620 });
  assert.equal((await all('select * from session_players')).length, 4);
});

test('sending the same save again (the answer was lost) changes nothing and is not a conflict', async () => {
  const c = await client('owner'), s = await open(c), body = night({ matches: [match(1)], adjustments: [{ id: 1, at: 0, to: 1550 }] }), id = saveId();
  await save(c, s, body, id);
  const was = await dump(), again = await save(c, s, body, id);
  assert.equal(again.status, 200); assert.equal(again.body.rev, 2);
  assert.equal(await dump(), was);
});

test('a save based on an older night is refused whole', async () => {
  const c = await client('owner'), s = await open(c);
  await save(c, s, night({ matches: [match(1)] }));
  const was = await dump();
  const r = await save(c, s, night({ matches: [match(1, [1, 3], [2, 4], 1)], players: [1, 2, 3, 4, 5] }));
  assert.equal(r.status, 409); assert.equal(r.body.code, 'CONFLICT'); assert.equal(r.body.rev, 2);
  assert.equal(await dump(), was);
});

test('two devices saving at the same moment: exactly one lands', async () => {
  const c = await client('owner'), s = await open(c);
  const rs = await Promise.all([match(1), match(1, [1, 3], [2, 4], 1), match(1, [1, 4], [2, 3], 1)].map((m) => save(c, s, night({ matches: [m] }))));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await all('select * from match_players')).length, 4);
});

test('editing, deleting and re-seating matches leaves no trace of the old ones', async () => {
  const c = await client('owner'), s = await open(c);
  let r = await save(c, s, night({ players: [1, 2, 3, 4, 5, 6], matches: [match(1), match(2), match(3, [1, 5], [2, 6])] }));
  s.rev = r.body.rev;
  r = await save(c, s, night({ players: [1, 2, 3, 4], matches: [match(1, [1, 2], [3, 4], 1), match(2, [1, 5], [2, 6])], adjustments: [] }));
  assert.equal(r.status, 200);
  assert.deepEqual((await all('select seq, winner from matches')), [{ seq: 1, winner: 1 }, { seq: 2, winner: 0 }]);
  assert.deepEqual((await all('select player_id from match_players where seq = 2 order by 1')).map((x) => x.player_id), [1, 2, 5, 6]);
  assert.deepEqual((await all('select player_id from session_players order by 1')).map((x) => x.player_id), [1, 2, 3, 4]);
});

test('a save that breaks halfway leaves nothing behind', async () => {
  const c = await client('owner'), s = await open(c);
  await save(c, s, night({ matches: [match(1)] })); s.rev = 2;
  const was = await dump();
  const r = await save(c, s, night({ matches: [match(1, [1, 3], [2, 4]), match(2, [1, 2], [3, 7])] }));      // player 7 is in club 2: refused by the last statements
  assert.equal(r.status, 403);
  assert.equal(await dump(), was);
});

test('only what changed is written', async () => {
  const c = await client('owner'), s = await open(c), ms = Array.from({ length: 30 }, (_, i) => match(i + 1));
  await save(c, s, night({ matches: ms })); s.rev = 2;
  const r = await save(c, s, night({ matches: [...ms, match(31)] }));
  assert.ok(r.body.written <= 12, 'rows written: ' + r.body.written);
});

test('a closed night takes no more saves', async () => {
  const c = await client('owner'), s = await open(c);
  await save(c, s, night({ matches: [match(1)] }));
  const r = await c.post(`/clubs/1/sessions/${s.id}/close`, { rev: 2, save_id: saveId(), players: [{ id: 1, start_mmr: 1533, start_sigma: 111.5, career_games: 1 }] });
  assert.equal(r.status, 200);
  const was = await dump();
  const late = await save(c, { id: s.id, rev: 3 }, night({ matches: [match(1), match(2)] }));
  assert.equal(late.status, 409); assert.equal(late.body.code, 'P0002');
  assert.equal((await save(c, { id: 999, rev: 1 }, night())).body.code, 'P0002');
  assert.equal(await dump(), was);
  const row = await one('select * from sessions');
  assert.deepEqual([row.status, row.state, row.live, row.share_token], ['closed', null, null, null]); assert.ok(row.ended_at);
  assert.deepEqual(await one('select start_mmr, start_sigma, career_games from players where id = 1'), { start_mmr: 1533, start_sigma: 111.5, career_games: 1 });
  assert.equal((await c.get('/clubs/1/sessions/open')).body, null);
});

test('closing: a stale device cannot, a resend is fine, another club\'s players are untouched', async () => {
  const c = await client('owner'), s = await open(c);
  await save(c, s, night({ matches: [match(1)] }));
  const carry = [{ id: 1, start_mmr: 1533, start_sigma: null, career_games: 1 }, { id: 7, start_mmr: 9, start_sigma: null, career_games: 9 }];
  const close = (rev, id) => c.post(`/clubs/1/sessions/${s.id}/close`, { rev, save_id: id, players: carry });
  assert.equal((await close(1, saveId())).body.code, 'CONFLICT');
  assert.equal((await one('select start_mmr m from players where id = 1')).m, 1500);
  const id = saveId();
  assert.equal((await close(2, id)).status, 200); assert.equal((await close(2, id)).status, 200);
  assert.equal((await close(3, saveId())).body.code, 'P0002');
  assert.equal((await one('select start_mmr m from players where id = 7')).m, 1500);
});

test('watching: nothing new, a change, and a night closed elsewhere', async () => {
  const c = await client('owner'), w = (q) => c.get('/clubs/1/sessions/watch' + q).then((r) => r.body);
  assert.deepEqual(await w(''), { changed: false });
  const s = await open(c);
  assert.equal((await w('')).session.id, s.id);
  assert.deepEqual(await w(`?id=${s.id}&rev=1`), { changed: false });
  await save(c, s, night({ state: { by: 'dev' } }));
  const r = await w(`?id=${s.id}&rev=1`);
  assert.deepEqual([r.changed, r.session.rev, r.session.state.by], [true, 2, 'dev']);
  await c.post(`/clubs/1/sessions/${s.id}/close`, { rev: 2, save_id: saveId(), players: [] });
  assert.deepEqual(await w(`?id=${s.id}&rev=2`).then((x) => [x.session.id, x.session.status]), [s.id, 'closed']);
});

test('re-dating an unused night', async () => {
  const c = await client('owner'), s = await open(c);
  const r = await c.patch(`/clubs/1/sessions/${s.id}`, { title: 'ใหม่', played_on: '2026-12-26' });
  assert.deepEqual([r.body.title, r.body.played_on, r.body.rev], ['ใหม่', '2026-12-26', 2]);
  assert.equal((await c.patch(`/clubs/1/sessions/${s.id}`, { title: 'x', played_on: '26/12' })).status, 422);
});

test('bad nights are refused before the database', async () => {
  const c = await client('owner'), s = await open(c), was = await dump();
  const m = match(1), bad = [
    night({ matches: [match(2)] }), night({ matches: [match(1), match(1)] }), night({ matches: [{ ...m, a: [1] }] }), night({ matches: [{ ...m, w: 2 }] }),
    night({ matches: [{ ...m, players: m.players.slice(1) }] }), night({ matches: [match(1, [1, 1], [3, 4])] }), night({ matches: [{ ...m, sc: [100, 1] }] }),
    night({ matches: [{ ...m, mode: 'x' }] }), night({ matches: [{ ...m, started_at: 'soon' }] }), night({ players: [1, 1] }), night({ players: [-5] }),
    { ...night(), court_modes: [] }, { ...night(), court_modes: Array(11).fill('normal') }, { ...night(), state: null }, { ...night(), flex: 'x' }, { ...night(), rev: null }, { ...night(), save_id: '' },
  ];
  for (const b of bad) assert.equal((await save(c, s, b.save_id === '' || b.rev === null ? { ...b } : b)).status, 422, JSON.stringify(b).slice(0, 200));
  assert.equal(await dump(), was);
});

test('past nights: days, all nights page by page, export', async () => {
  const c = await client('owner');
  for (let i = 0; i < 3; i++) {
    const s = await open(c); await save(c, s, night({ matches: [match(1), match(2, [1, 2], [3, 4], 1, { sc: [10, 21] })] }));
    await c.post(`/clubs/1/sessions/${s.id}/close`, { rev: 2, save_id: saveId(), players: [] });
    await sql('update sessions set played_on = ? where id = ?', '2026-12-0' + (i + 1), s.id).run();
  }
  const d = (await c.get('/clubs/1/days?limit=2')).body;
  assert.deepEqual(d.sessions.map((s) => s.played_on), ['2026-12-03', '2026-12-02']);
  assert.equal(d.matches.length, 4);
  assert.ok(d.next);
  const d2 = (await c.get('/clubs/1/days?limit=2&after=' + d.next)).body;
  assert.deepEqual([d2.sessions.map((s) => s.played_on), d2.matches.length, d2.next], [['2026-12-01'], 2, null]);
  for (const list of ['days', 'nights']) assert.equal((await c.get(`/clubs/1/${list}?limit=11`)).status, 422, 'a page over 10 nights costs too much CPU');
  const m = d.matches.find((x) => x.seq === 2);
  assert.deepEqual([m.team_a, m.winner, m.score_b, m.match_players.length], [[1, 2], 1, 21, 4]);
  assert.deepEqual(m.match_players[0], { player_id: 1, won: false, rating_before: 1500, rating_after: 1485 });
  const p1 = (await c.get('/clubs/1/nights?limit=2')).body;
  assert.equal(p1.sessions.length, 2); assert.equal(p1.matches.length, 4); assert.ok(p1.next);
  const p2 = (await c.get('/clubs/1/nights?limit=2&after=' + p1.next)).body;
  assert.equal(p2.sessions.length, 1); assert.equal(p2.next, null);
  const x = (await c.get('/clubs/1/export')).body;
  assert.deepEqual([x.club.name, x.players.length, x.pair_rules.length], ['ก๊วนแบด', 6, 0]);
  const full = (await c.get('/clubs/1/nights?full=1')).body;
  assert.equal(full.session_players.length, 12); assert.equal(full.rating_adjustments.length, 0);
  assert.ok(!JSON.stringify([x, full]).includes('share_token'));
});

test('a day from the old app is imported once, closed, with its matches', async () => {
  const c = await client('owner'), day = { ts: 1, label: 'วันเก่า', players: [], matches: [] };
  const body = { save_id: saveId(), title: 'วันเก่า (นำเข้า)', ended_at: '2026-10-19T14:00:00.000Z', day, matches: [{ seq: 1, mode: 'normal', a: [1, 2], b: [3, 4], w: 1 }] };
  const r = await c.post('/clubs/1/sessions/import', body);
  assert.equal(r.status, 200);
  assert.equal((await c.post('/clubs/1/sessions/import', body)).body, r.body);
  const d = (await c.get('/clubs/1/days')).body;
  assert.equal(d.sessions.length, 1); assert.deepEqual(d.sessions[0].state.importedDay, day);
  assert.deepEqual(d.matches[0].match_players.map((x) => [x.player_id, x.won, x.rating_after]), [[1, false, null], [2, false, null], [3, true, null], [4, true, null]]);
});

test('the same import sent twice at once is stored once', async () => {
  const c = await client('owner'), body = { save_id: saveId(), title: 'วันเก่า', ended_at: null, day: { matches: [] }, matches: [{ seq: 1, mode: 'normal', a: [1, 2], b: [3, 4], w: 1 }] };
  const rs = await Promise.all([1, 2, 3].map(() => c.post('/clubs/1/sessions/import', body)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]); assert.equal(new Set(rs.map((r) => r.body)).size, 1);
  assert.equal((await all('select * from sessions')).length, 1); assert.equal((await all('select * from match_players')).length, 4);
});

test('a night with thousands of MMR edits can still be saved', async () => {
  const c = await client('owner'), s = await open(c);
  const r = await save(c, s, night({ adjustments: Array.from({ length: 3000 }, (_, i) => ({ id: 1 + (i % 6), at: 0, to: 1500 })) }));
  assert.equal(r.status, 200);
});

test('a full night (24 people, 40 matches) stays far below the free allowance', async () => {
  const require = createRequire(import.meta.url); globalThis.window = globalThis;
  const A = require('../../js/algo.js').ratings ? require('../../js/algo.js') : globalThis.Algo;
  const c = await client('owner');
  await sql(`insert into players (club_id, name, name_key) values ${Array.from({ length: 18 }, (_, i) => `(1,'p${i}','p${i}')`).join(',')}`).run();
  const ids = (await all('select id from players where club_id = 1 order by id')).map((p) => p.id), s = await open(c);
  let written = 0, saves = 0; const done = [];
  const push = async () => {
    const trail = []; A.ratings(done.map((m) => ({ t: [m.a, m.b], w: m.w, mode: m.mode })), ids.map((id) => ({ id, start: 1500, sigma: null, games: 0, level: 'I' })), [], trail);
    const ms = done.map((m, i) => ({ ...m, players: m.players.map((p) => ({ ...p, before: +trail[i].before[p.id].toFixed(2), after: +trail[i].after[p.id].toFixed(2) })) }));
    const r = await save(c, s, night({ players: ids, matches: ms, state: { at: saves } }));
    assert.equal(r.status, 200, JSON.stringify(r.body)); s.rev = r.body.rev; written += r.body.written; saves++;
  };
  for (let i = 0; i < 24; i++) await push();                                  // check-ins
  for (let i = 0; i < 40; i++) {
    const t = [0, 1, 2, 3].map((k) => ids[(i * 5 + k * 7) % 24]);
    await push();                                                             // draw
    await push();                                                             // pick a winner
    done.push(match(i + 1, [t[0], t[1]], [t[2], t[3]], i % 2)); await push(); // result
  }
  done[4] = { ...done[4], w: 1 - done[4].w, players: done[4].players.map((p) => ({ ...p, won: !p.won })) }; await push();   // fixing an early result moves every later rating
  console.log(`# full night: ${saves} saves, ${written} rows written`);
  assert.ok(written < 10000, 'rows written: ' + written);
});
