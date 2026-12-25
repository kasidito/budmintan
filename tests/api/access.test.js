/* Every case of tests/db/permissions.sql, asked of the API, plus the rules of supabase/functions/manage-admins. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, reset, client, keyFor, all, one, sql, night, EMAIL, PASSWORD } from './helpers.js';

before(start); after(stop); beforeEach(reset);
const open = async (c, club) => (await c.post(`/clubs/${club}/sessions`, { title: 'คืน', court_modes: ['normal'], flex: 4 })).body;
const snapshot = async () => JSON.stringify(await Promise.all(['clubs', 'club_admins', 'players', 'sessions', 'session_players', 'matches', 'match_players', 'rating_adjustments', 'pair_rules', 'client_logs'].map((t) => all('select * from ' + t))));

/* Every route that names a club. Adding a route without adding it here fails the last test of this file. */
const ROUTES = (sid) => [
  ['PATCH', '/clubs/1', { name: 'hacked' }], ['POST', '/clubs/1/leave', {}], ['POST', '/clubs/1/delete', { name: 'ก๊วนแบด' }],
  ['GET', '/clubs/1/players'], ['POST', '/clubs/1/players', { name: 'intruder', level: 'I' }], ['PATCH', '/clubs/1/players/1', { name: 'hacked' }],
  ['GET', '/clubs/1/rules'], ['POST', '/clubs/1/rules', { a: 1, b: 2, kind: 'with' }], ['DELETE', '/clubs/1/rules/1', {}],
  ['GET', '/clubs/1/sessions/open'], ['GET', '/clubs/1/sessions/watch'], ['POST', '/clubs/1/sessions', { title: 't', court_modes: ['normal'], flex: 4 }],
  ['PATCH', `/clubs/1/sessions/${sid}`, { title: 'hacked', played_on: '2026-12-25' }],
  ['POST', `/clubs/1/sessions/${sid}/sync`, { rev: 1, save_id: 'x'.repeat(16), ...night() }],
  ['POST', `/clubs/1/sessions/${sid}/close`, { rev: 1, save_id: 'x'.repeat(16), players: [] }],
  ['PUT', `/clubs/1/sessions/${sid}/live`, { share_token: 't'.repeat(16), live: {} }],
  ['POST', '/clubs/1/sessions/import', { title: 't', ended_at: null, day: {}, matches: [] }],
  ['GET', '/clubs/1/days'], ['GET', '/clubs/1/nights'], ['GET', '/clubs/1/export'],
  ['POST', '/clubs/1/admins', { action: 'list' }],
];

for (const [who, status] of [['other', 403], ['nobody', 403], [null, 401]]) {
  test(`${who ?? 'a visitor'} gets nothing from club 1 and changes nothing in it`, async () => {
    const s = await open(await client('owner'), 1);
    const c = await client(who), was = await snapshot();
    for (const [m, p, b] of ROUTES(s.id)) {
      const r = await c.call(m, p, b);
      assert.equal(r.status, status, `${m} ${p}`);
      assert.deepEqual(Object.keys(r.body).sort(), ['code', 'error'], `${m} ${p}`);
    }
    assert.equal(await snapshot(), was);
  });
}

test('a night, player or rule of club 1 cannot be reached through club 2', async () => {
  const owner = await client('owner'), other = await client('other');
  const s = await open(owner, 1);
  const rule = (await owner.post('/clubs/1/rules', { a: 1, b: 2, kind: 'with' })).body;
  const was = await snapshot();
  assert.equal((await other.patch('/clubs/2/players/1', { name: 'hacked' })).status, 404);
  assert.equal((await other.patch(`/clubs/2/sessions/${s.id}`, { title: 'hacked', played_on: '2026-12-25' })).status, 409);
  assert.equal((await other.post(`/clubs/2/sessions/${s.id}/sync`, { rev: s.rev, save_id: 'x'.repeat(16), ...night({ players: [7, 8] }) })).body.code, 'P0002');
  assert.equal((await other.post(`/clubs/2/sessions/${s.id}/close`, { rev: s.rev, save_id: 'x'.repeat(16), players: [] })).body.code, 'P0002');
  await other.put(`/clubs/2/sessions/${s.id}/live`, { share_token: 't'.repeat(16), live: {} });
  await other.del('/clubs/2/rules/' + rule.id);
  assert.deepEqual((await other.get(`/clubs/2/sessions/watch?id=${s.id}&rev=0`)).body, { changed: true, session: null });
  assert.equal(await snapshot(), was);
});

test('players of another club cannot be put into a night or a rule', async () => {
  const other = await client('other'), s = await open(other, 2), was = await snapshot();
  const r = await other.post(`/clubs/2/sessions/${s.id}/sync`, { rev: s.rev, save_id: 'x'.repeat(16), ...night({ players: [7, 1] }) });
  assert.equal(r.status, 403); assert.equal(r.body.code, '42501');
  assert.equal((await other.post('/clubs/2/rules', { a: 7, b: 1, kind: 'apart' })).status, 403);
  assert.equal(await snapshot(), was);
});

test('the database itself refuses rows that mix two clubs', async () => {
  const s = await open(await client('owner'), 1);
  const bad = (q, ...a) => assert.rejects(sql(q, ...a).run(), /FOREIGN KEY/);
  await bad('insert into session_players (club_id, session_id, player_id) values (1, ?, 7)', s.id);
  await bad('insert into session_players (club_id, session_id, player_id) values (2, ?, 7)', s.id);
  await bad("insert into matches (club_id, session_id, seq, court, team_a, team_b, winner, ended_at) values (2, ?, 1, 0, '[7,8]', '[7,8]', 0, 'x')", s.id);
  await bad('insert into rating_adjustments (club_id, session_id, idx, player_id, at_seq, to_mmr) values (1, ?, 0, 7, 0, 1500)', s.id);
  await bad("insert into pair_rules (club_id, a, b, kind) values (1, 1, 7, 'with')");
});

test('each admin sees only their clubs', async () => {
  assert.deepEqual((await (await client('owner')).get('/clubs')).body, [{ id: 1, name: 'ก๊วนแบด' }]);
  assert.deepEqual((await (await client('other')).get('/clubs')).body, [{ id: 2, name: 'ก๊วนอื่น' }]);
  assert.deepEqual((await (await client('nobody')).get('/clubs')).body, []);
});

test('an admin creates a club and runs it; someone without a club cannot', async () => {
  const c = await client('owner');
  const r = await c.post('/clubs', { name: '  ก๊วนใหม่ ' });
  assert.equal(r.status, 200);
  assert.deepEqual((await c.get('/clubs')).body[1], { id: r.body, name: 'ก๊วนใหม่' });
  assert.equal((await (await client('nobody')).post('/clubs', { name: 'nope' })).status, 403);
  assert.equal((await c.post('/clubs', { name: '   ' })).status, 422);
});

test('leaving: not the only club, not the last admin', async () => {
  const c = await client('owner');
  assert.equal((await c.post('/clubs/1/leave')).body.error, 'only_club');
  await c.post('/clubs', { name: 'สอง' });
  const r = await c.post('/clubs/1/leave');
  assert.equal(r.body.error, 'last_admin'); assert.equal(r.body.code, 'P0001');
  await sql("insert into club_admins (club_id, user_id) values (1, 'other')").run();
  assert.equal((await c.post('/clubs/1/leave')).status, 200);
  assert.equal((await c.get('/clubs/1/players')).status, 403);
});

test('two admins leaving at the same moment do not leave the club empty', async () => {
  await sql("insert into club_admins (club_id, user_id) values (1, 'other')").run();
  const a = await client('owner'), b = await client('other');
  await a.post('/clubs', { name: 'สอง' });
  await Promise.all([a.post('/clubs/1/leave'), b.post('/clubs/1/leave')]);
  assert.equal((await all('select * from club_admins where club_id = 1')).length, 1);
});

test('deleting a club needs its name and another club, and takes only its own data', async () => {
  const c = await client('owner'), s = await open(c, 1);
  await c.post(`/clubs/1/sessions/${s.id}/sync`, { rev: s.rev, save_id: 'x'.repeat(16), ...night({ adjustments: [{ id: 1, at: 0, to: 1600 }] }) });
  await c.post('/clubs/1/rules', { a: 1, b: 2, kind: 'with' });
  assert.equal((await c.post('/clubs/1/delete', { name: 'ก๊วนแบด' })).body.error, 'only_club');
  await c.post('/clubs', { name: 'สอง' });
  assert.equal((await c.post('/clubs/1/delete', { name: 'ผิด' })).body.error, 'name_mismatch');
  assert.equal((await c.post('/clubs/1/delete', { name: ' ก๊วนแบด ' })).status, 200);
  assert.equal((await all('select * from players where club_id = 1')).length, 0);
  assert.equal((await all('select * from sessions')).length, 0);
  assert.equal((await all('select * from players where club_id = 2')).length, 2);
});

test('members: names are unique in a club whatever the letter case, and free in another club', async () => {
  const c = await client('owner');
  assert.equal((await c.post('/clubs/1/players', { name: 'ARD', level: 'I' })).body.code, '23505');
  const p = (await c.post('/clubs/1/players', { name: 'Éva', level: 'A' })).body;
  assert.deepEqual({ ...p, id: 0, created_at: 0, updated_at: 0 }, { id: 0, club_id: 1, name: 'Éva', level: 'A', start_mmr: 1500, start_sigma: null, aliases: [], career_games: 0, active: true, created_at: 0, updated_at: 0 });
  assert.equal((await c.post('/clubs/1/players', { name: 'éva' })).body.code, '23505');
  assert.equal((await c.patch(`/clubs/1/players/${p.id}`, { name: 'ชิน' })).body.code, '23505');
  assert.equal((await (await client('other')).post('/clubs/2/players', { name: 'ชิน' })).status, 200);
});

test('members: only the listed fields can change', async () => {
  const c = await client('owner');
  assert.equal((await c.patch('/clubs/1/players/1', { aliases: ['ชินๆ'], active: false, level: 'P', start_mmr: 1800 })).status, 200);
  const p = (await c.get('/clubs/1/players')).body[0];
  assert.deepEqual([p.aliases, p.active, p.level, p.start_mmr, 'name_key' in p], [['ชินๆ'], false, 'P', 1800, false]);
  for (const b of [{ club_id: 2 }, { id: 99 }, {}, { level: 'X' }, { start_mmr: 'x' }, { aliases: [1] }, { name: '' }, { active: 1 }])
    assert.equal((await c.patch('/clubs/1/players/1', b)).status, 422, JSON.stringify(b));
});

test('pair rules: once per pair, both ways round', async () => {
  const c = await client('owner');
  const r = (await c.post('/clubs/1/rules', { a: 1, b: 2, kind: 'with' })).body;
  assert.deepEqual(r, { id: r.id, a: 1, b: 2, kind: 'with' });
  assert.equal((await c.post('/clubs/1/rules', { a: 2, b: 1, kind: 'apart' })).body.code, '23505');
  assert.equal((await c.post('/clubs/1/rules', { a: 1, b: 1, kind: 'apart' })).status, 422);
  await c.del('/clubs/1/rules/' + r.id);
  assert.deepEqual((await c.get('/clubs/1/rules')).body, []);
});

test('other admins: list, add, remove, reset', async () => {
  const c = await client('owner'), adm = (b) => c.post('/clubs/1/admins', b);
  assert.deepEqual((await adm({ action: 'list' })).body.admins.map((a) => [a.id, a.email, a.me]), [['owner', EMAIL.owner, true]]);
  assert.equal((await adm({ action: 'add', email: 'new@example.com' })).body.error, 'short_password');
  assert.equal((await adm({ action: 'add', email: 'bad' })).body.error, 'bad_email');
  const key = await keyFor('new@example.com', 'start-pass');
  const r = await adm({ action: 'add', email: 'New@Example.com', key });
  assert.equal(r.body.created, true); assert.equal(r.body.admins.length, 2);
  const n = await client(null);
  assert.equal((await n.post('/auth/sign-in', { email: 'new@example.com', key })).status, 200);
  assert.equal((await n.get('/clubs/1/players')).status, 200);
  assert.equal((await adm({ action: 'remove', id: 'owner' })).body.error, 'cannot_remove_self');
  const id = r.body.admins.find((a) => !a.me).id;
  const key2 = await keyFor('new@example.com', 'second-pass');
  assert.equal((await adm({ action: 'reset', id, key: key2 })).status, 200);
  assert.equal((await n.get('/auth/me')).body.user, null);           // a reset signs that person out
  assert.equal((await n.post('/auth/sign-in', { email: 'new@example.com', key: key2 })).status, 200);
  assert.equal((await adm({ action: 'remove', id })).body.admins.length, 1);
  assert.equal((await n.get('/clubs/1/players')).status, 403);
  assert.equal((await adm({ action: 'reset', id: 'owner', key })).body.error, 'use_change_password');
  assert.equal((await adm({ action: 'x' })).body.error, 'unknown_action');
});

test('adding an existing account keeps its password', async () => {
  await client('other');
  const c = await client('owner');
  const r = await c.post('/clubs/1/admins', { action: 'add', email: EMAIL.other, key: await keyFor(EMAIL.other, 'stolen') });
  assert.equal(r.body.created, false);
  const v = await client(null);
  assert.equal((await v.post('/auth/sign-in', { email: EMAIL.other, key: await keyFor(EMAIL.other, 'stolen') })).status, 401);
  assert.equal((await v.post('/auth/sign-in', { email: EMAIL.other, key: await keyFor(EMAIL.other, PASSWORD) })).status, 200);
});

test('no reset for someone who also runs a club the caller does not', async () => {
  await sql("insert into club_admins (club_id, user_id) values (1, 'other')").run();
  const c = await client('owner'), key = await keyFor(EMAIL.other, 'stolen');
  const r = await c.post('/clubs/1/admins', { action: 'reset', id: 'other', key });
  assert.equal(r.status, 403); assert.equal(r.body.error, 'other_club_admin');
  assert.equal((await c.post('/clubs/1/admins', { action: 'reset', id: 'nobody', key })).body.error, 'not_admin_target');
});

test('live view: the right token, on an open night, and only the trimmed picture', async () => {
  const c = await client('owner'), v = await client(null), s = await open(c, 1), token = 'tok-0123456789abcdef';
  await c.put(`/clubs/1/sessions/${s.id}/live`, { share_token: token, live: { courts: [] } });
  const r = await v.post('/live', { token });
  assert.deepEqual(r.body, { club: 'ก๊วนแบด', title: 'คืน', live: { courts: [] } });
  assert.equal((await v.post('/live', { token: 'tok-wrong-000000000' })).body, null);
  assert.equal((await v.post('/live', { token: 'short' })).body, null);
  await c.put(`/clubs/1/sessions/${s.id}/live`, { share_token: null, live: null });
  assert.equal((await v.post('/live', { token })).body, null);
  await c.put(`/clubs/1/sessions/${s.id}/live`, { share_token: token, live: { courts: [] } });
  await c.post(`/clubs/1/sessions/${s.id}/close`, { rev: s.rev, save_id: 'x'.repeat(16), players: [] });
  assert.equal((await v.post('/live', { token })).body, null);
});

test('error logs: own club or none, always as yourself, never read back', async () => {
  const c = await client('owner'), row = { club_id: 1, kind: 'error', message: 'm', detail: null, tab: 'courts', app_version: '1', device: 'd' };
  assert.equal((await c.post('/logs', row)).status, 200);
  assert.equal((await c.post('/logs', { ...row, club_id: null, user_id: 'other' })).status, 200);
  assert.equal((await c.post('/logs', { ...row, club_id: 2 })).status, 403);
  assert.equal((await c.post('/logs', { ...row, kind: 'x' })).status, 422);
  assert.equal((await c.post('/logs', { ...row, message: 'x'.repeat(501) })).status, 422);
  assert.equal((await (await client(null)).post('/logs', row)).status, 401);
  assert.deepEqual((await all('select user_id from client_logs')).map((x) => x.user_id), ['owner', 'owner']);
  assert.equal((await c.get('/logs')).status, 405);
});

test('no club route is missing from the list above', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../../worker/index.ts', import.meta.url), 'utf8');
  const have = [...src.matchAll(/^\s*\['(GET|POST|PATCH|PUT|DELETE)', '(\/clubs\/:club[^']*)'/gm)].map((m) => m[1] + ' ' + m[2]).sort();
  const tested = ROUTES(5).map(([m, p]) => m + ' ' + p.replace('/clubs/1', '/clubs/:club').replace(/\/\d+/, '/:id')).sort();
  assert.ok(have.length > 10); assert.deepEqual(have, tested);
});
