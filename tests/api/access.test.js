/* Every case of tests/db/permissions.sql, asked of the API, plus the rules of supabase/functions/manage-admins. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, reset, client, keyFor, all, one, sql, night, EMAIL, PASSWORD } from './helpers.js';

before(start); after(stop); beforeEach(reset);
const open = async (c, club) => (await c.post(`/clubs/${club}/sessions`, { title: 'คืน', court_modes: ['normal'], flex: 4 })).body;
const snapshot = async () => JSON.stringify(await Promise.all(['clubs', 'club_admins', 'players', 'sessions', 'session_players', 'matches', 'match_players', 'rating_adjustments', 'pair_rules', 'client_logs', 'club_invites', 'password_links', 'users'].map((t) => all('select * from ' + t))));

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

const adm = (c, body, club = 1) => c.post(`/clubs/${club}/admins`, body);
const invite = async (c, email, club = 1) => (await adm(c, { action: 'add', email }, club)).body.token;
const NEW = 'new@example.com';

test('inviting: the link lets a new person set a password and join, once', async () => {
  const c = await client('owner');
  const r = await adm(c, { action: 'add', email: ' New@Example.com ' });
  assert.equal(r.status, 200); assert.match(r.body.token, /^[\w-]{43}$/);
  assert.deepEqual(r.body.admins.map((a) => [a.id, a.email, a.me]), [['owner', EMAIL.owner, true]]);
  assert.deepEqual(r.body.invites.map((x) => x.email), [NEW]);
  assert.equal(await one('select * from users where email = ?', NEW), null);          // no account until the link is used
  assert.ok(!JSON.stringify(await all('select * from club_invites')).includes(r.body.token));
  const n = await client(null), token = r.body.token, key = await keyFor(NEW, 'my-own-pass');
  assert.deepEqual((await n.post('/auth/invite-info', { token })).body, { club: 'ก๊วนแบด', email: NEW, account: false });
  assert.equal((await n.post('/auth/invite', { token })).status, 422);                // a new account needs a password
  const j = await n.post('/auth/invite', { token, key });
  assert.equal(j.status, 200); assert.equal(j.body.user.email, NEW); assert.equal(j.body.club, 1);
  assert.equal((await n.get('/clubs/1/players')).status, 200);
  assert.equal((await n.get('/clubs/2/players')).status, 403);
  assert.equal((await (await client(null)).post('/auth/invite', { token, key })).body.error, 'bad_link');
  assert.equal((await (await client(null)).post('/auth/sign-in', { email: NEW, key })).status, 200);
  assert.deepEqual((await adm(c, { action: 'list' })).body.invites, []);
});

test('inviting: opened twice at once, one account and one winner', async () => {
  const token = await invite(await client('owner'), NEW), key = await keyFor(NEW, 'p');
  const rs = await Promise.all([1, 2, 3].map(async () => (await client(null)).post('/auth/invite', { token, key })));
  assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal((await all('select * from users where email = ?', NEW)).length, 1);
});

test('inviting someone who has an account: only that person, signed in, and their password stays', async () => {
  const c = await client('owner'), other = await client('other'), token = await invite(c, EMAIL.other), v = await client(null);
  assert.equal((await v.post('/auth/invite-info', { token })).body.account, true);
  const key = await keyFor(EMAIL.other, 'stolen');
  for (const who of [v, c]) { const r = await who.post('/auth/invite', { token, key }); assert.equal(r.status, 403); assert.equal(r.body.error, 'sign_in_first'); }
  assert.equal((await v.post('/auth/sign-in', { email: EMAIL.other, key })).status, 401);
  assert.equal((await other.post('/auth/invite', { token })).body.club, 1);
  assert.equal((await other.get('/clubs/1/players')).status, 200);
  assert.equal((await v.post('/auth/sign-in', { email: EMAIL.other, key: await keyFor(EMAIL.other, PASSWORD) })).status, 200);
});

test('someone who took an email first does not follow it into the next club', async () => {
  const attacker = await client('other'), sham = await client(null);
  await sham.post('/auth/invite', { token: await invite(attacker, 'victim@example.com', 2), key: await keyFor('victim@example.com', 'known') });
  assert.equal((await sham.get('/clubs/2/players')).status, 200);
  await invite(await client('owner'), 'victim@example.com');
  assert.equal((await sham.get('/clubs/1/players')).status, 403);
  assert.equal((await sham.get('/clubs/1/export')).status, 403);
});

test('an invitation that is old, replaced, cancelled, or made by an admin who has left is dead', async () => {
  const c = await client('owner'), v = await client(null), key = await keyFor(NEW, 'p');
  const dead = async (token) => { assert.equal((await v.post('/auth/invite-info', { token })).status, 400); assert.equal((await v.post('/auth/invite', { token, key })).body.error, 'bad_link'); };
  const first = await invite(c, NEW), second = await invite(c, NEW);
  await dead(first);
  await sql('update club_invites set expires_at = ?', Date.now() - 1).run(); await dead(second);
  assert.deepEqual((await adm(c, { action: 'list' })).body.invites, []);
  const third = await invite(c, NEW);
  assert.deepEqual((await adm(c, { action: 'uninvite', email: NEW })).body.invites, []); await dead(third);
  await sql("insert into club_admins (club_id, user_id) values (1, 'other')").run();
  const kept = await invite(await client('other'), NEW);
  await adm(c, { action: 'remove', id: 'other' }); await dead(kept);
  assert.equal(await one('select * from users where email = ?', NEW), null);
});

test('other admins: bad input, removing, and what the list shows', async () => {
  const c = await client('owner');
  assert.equal((await adm(c, { action: 'add', email: 'bad' })).body.error, 'bad_email');
  assert.equal((await adm(c, { action: 'add', email: EMAIL.owner })).body.error, 'already_admin');
  assert.equal((await adm(c, { action: 'remove', id: 'owner' })).body.error, 'cannot_remove_self');
  assert.equal((await adm(c, { action: 'x' })).body.error, 'unknown_action');
  await sql("insert into club_admins (club_id, user_id) values (1, 'other')").run();
  const o = await client('other');
  assert.equal((await adm(c, { action: 'remove', id: 'other' })).body.admins.length, 1);
  assert.equal((await o.get('/clubs/1/players')).status, 403);
});

test('resetting a co-admin gives a link; nothing changes until it is used', async () => {
  const mate = await client('nobody'), old = await keyFor(EMAIL.nobody, PASSWORD);
  await sql("insert into club_admins (club_id, user_id) values (1, 'nobody')").run();
  const c = await client('owner'), r = await adm(c, { action: 'reset', id: 'nobody' });
  assert.equal(r.status, 200); assert.match(r.body.token, /^[\w-]{43}$/);
  assert.equal((await mate.get('/clubs/1/players')).status, 200);
  const n = await client(null), key = await keyFor(EMAIL.nobody, 'second');
  assert.equal((await n.post('/auth/link', { token: r.body.token, key })).status, 200);
  assert.equal((await mate.get('/auth/me')).body.user, null);
  assert.equal((await n.post('/auth/sign-in', { email: EMAIL.nobody, key: old })).status, 401);
  assert.equal((await adm(c, { action: 'reset', id: 'owner' })).body.error, 'use_change_password');
});

test('no reset for someone who also runs a club the caller does not, nor after that becomes true', async () => {
  await sql("insert into club_admins (club_id, user_id) values (1, 'other'), (1, 'nobody')").run();
  const c = await client('owner');
  const r = await adm(c, { action: 'reset', id: 'other' });
  assert.equal(r.status, 403); assert.equal(r.body.error, 'other_club_admin');
  const { token } = (await adm(c, { action: 'reset', id: 'nobody' })).body, key = await keyFor(EMAIL.nobody, 'stolen');
  await sql("insert into club_admins (club_id, user_id) values (2, 'nobody')").run();
  assert.equal((await (await client(null)).post('/auth/link', { token, key })).body.error, 'bad_link');
  await sql("delete from club_admins where user_id = 'nobody'").run();
  assert.equal((await adm(c, { action: 'reset', id: 'nobody' })).body.error, 'not_admin_target');
});

test('a reset link made by an admin who was then removed is dead', async () => {
  await sql("insert into club_admins (club_id, user_id) values (1, 'nobody')").run();
  const c = await client('owner'), leaver = await client('nobody');
  const { token } = (await adm(leaver, { action: 'reset', id: 'owner' })).body;
  await adm(c, { action: 'remove', id: 'nobody' });
  assert.equal((await (await client(null)).post('/auth/link', { token, key: await keyFor(EMAIL.owner, 'stolen') })).body.error, 'bad_link');
  assert.equal((await c.get('/clubs/1/players')).status, 200);
  await sql("delete from club_admins where user_id = 'owner'").run();       // still dead when its target runs no club at all
  assert.equal((await (await client(null)).post('/auth/link-info', { token })).body.error, 'bad_link');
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
