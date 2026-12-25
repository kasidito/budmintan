import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { start, stop, reset, client, keyFor, link, all, one, sql, EMAIL, PASSWORD, server } from './helpers.js';

before(start); after(stop); beforeEach(reset);
const TOKEN = (t) => t.padEnd(43, '0');

test('a visitor is nobody', async () => {
  const c = await client(null);
  assert.deepEqual(await c.get('/auth/me').then((r) => [r.status, r.body]), [200, { user: null }]);
});

test('a single-use link sets the password, signs in, and works once', async () => {
  await link('owner', 'abc');
  const c = await client(null);
  assert.deepEqual((await c.post('/auth/link-info', { token: TOKEN('abc') })).body, { email: EMAIL.owner });
  const key = await keyFor(EMAIL.owner, PASSWORD);
  const r = await c.post('/auth/link', { token: TOKEN('abc'), key });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.user, { id: 'owner', email: EMAIL.owner });
  assert.deepEqual((await c.get('/auth/me')).body.user, { id: 'owner', email: EMAIL.owner });
  const again = await (await client(null)).post('/auth/link', { token: TOKEN('abc'), key });
  assert.equal(again.status, 400); assert.equal(again.body.error, 'bad_link');
});

test('two people opening the same link at once: one wins', async () => {
  await link('owner', 'race');
  const key = await keyFor(EMAIL.owner, PASSWORD);
  const rs = await Promise.all([1, 2, 3].map(async () => (await client(null)).post('/auth/link', { token: TOKEN('race'), key })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400, 400]);
});

test('an expired link does nothing', async () => {
  await link('owner', 'old', -1000);
  const c = await client(null);
  assert.equal((await c.post('/auth/link-info', { token: TOKEN('old') })).status, 400);
  assert.equal((await c.post('/auth/link', { token: TOKEN('old'), key: 'a'.repeat(64) })).status, 400);
  assert.equal((await one("select pw_hash from users where id='owner'")).pw_hash, null);
});

test('sign in with the right password, in any letter case of the email', async () => {
  await client('owner');
  const c = await client(null);
  const r = await c.post('/auth/sign-in', { email: ' Owner@Example.com ', key: await keyFor(EMAIL.owner, PASSWORD) });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, 'owner');
  assert.ok((await one("select last_sign_in_at t from users where id='owner'")).t);
});

test('wrong password and unknown email get the same answer', async () => {
  await client('owner');
  const c = await client(null), key = await keyFor(EMAIL.owner, 'wrong');
  const a = await c.post('/auth/sign-in', { email: EMAIL.owner, key });
  const b = await c.post('/auth/sign-in', { email: 'who@example.com', key });
  const n = await c.post('/auth/sign-in', { email: EMAIL.nobody, key });       // exists, but has no password yet
  assert.equal(a.status, 401); assert.deepEqual(a.body, b.body); assert.deepEqual(a.body, n.body);
  assert.equal(a.cookie, null);
});

test('ten wrong tries lock that email for that address, even for the right password, and only there', async () => {
  await client('owner');
  const good = await keyFor(EMAIL.owner, PASSWORD), bad = await keyFor(EMAIL.owner, 'wrong');
  const c = await client(null);
  const tries = await Promise.all(Array.from({ length: 12 }, () => c.post('/auth/sign-in', { email: EMAIL.owner, key: bad })));
  assert.deepEqual([401, 429].map((s) => tries.filter((r) => r.status === s).length), [10, 2]);
  assert.equal((await c.post('/auth/sign-in', { email: EMAIL.owner, key: good })).status, 429);
  const elsewhere = await client(null); elsewhere.ip = '198.51.100.9';
  assert.equal((await elsewhere.post('/auth/sign-in', { email: EMAIL.owner, key: good })).status, 200);
  await sql('update login_failures set since = since - 16*60*1000').run();
  assert.equal((await c.post('/auth/sign-in', { email: EMAIL.owner, key: good })).status, 200);
});

test('a right password clears earlier wrong tries', async () => {
  await client('owner');
  const good = await keyFor(EMAIL.owner, PASSWORD), bad = await keyFor(EMAIL.owner, 'wrong'), c = await client(null);
  for (let i = 0; i < 6; i++) await c.post('/auth/sign-in', { email: EMAIL.owner, key: bad });
  assert.equal((await c.post('/auth/sign-in', { email: EMAIL.owner, key: good })).status, 200);
  assert.equal((await all('select * from login_failures')).length, 0);
});

test('the cookie is locked down, and the database only holds a hash of it', async () => {
  await client('owner');
  const c = await client(null);
  const r = await c.post('/auth/sign-in', { email: EMAIL.owner, key: await keyFor(EMAIL.owner, PASSWORD) });
  assert.match(r.cookie, /^__Host-bmm=[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/);
  const token = c.cookie.split('=')[1];
  assert.ok(!JSON.stringify(await all('select * from auth_sessions')).includes(token));
});

test('the stored password is neither the password nor the key the browser sent', async () => {
  await client('owner');
  const row = JSON.stringify(await one("select * from users where id='owner'"));
  assert.ok(!row.includes(PASSWORD)); assert.ok(!row.includes(await keyFor(EMAIL.owner, PASSWORD)));
});

test('sign out ends the session on the server', async () => {
  const c = await client('owner'), stolen = c.cookie;
  assert.equal((await c.post('/auth/sign-out')).status, 200);
  c.cookie = stolen;
  assert.equal((await c.get('/auth/me')).body.user, null);
  assert.equal((await c.get('/clubs')).status, 401);
});

test('an expired session is nobody; a session past half its life is extended', async () => {
  const c = await client('owner');
  await sql('update auth_sessions set expires_at = ?', Date.now() + 10 * 86400e3).run();
  const r = await c.get('/auth/me');
  assert.match(r.cookie, /Max-Age=2592000/);
  assert.ok((await one('select expires_at e from auth_sessions')).e > Date.now() + 29 * 86400e3);
  await sql('update auth_sessions set expires_at = ?', Date.now() - 1).run();
  assert.equal((await c.get('/auth/me')).body.user, null);
});

test('a session extended by a request that is refused still reaches the browser', async () => {
  const c = await client('owner');
  await sql('update auth_sessions set expires_at = ?', Date.now() + 10 * 86400e3).run();
  const r = await c.get('/clubs/2/players');
  assert.equal(r.status, 403); assert.match(r.cookie ?? '', /Max-Age=2592000/);
});

test('a link is not used up when setting the password fails', async () => {
  await link('owner', 'keep');
  await sql("create trigger broken before update on users begin select raise(abort, 'broken'); end").run();
  const c = await client(null), body = { token: TOKEN('keep'), key: await keyFor(EMAIL.owner, PASSWORD) };
  assert.equal((await c.post('/auth/link', body)).status, 500);
  await sql('drop trigger broken').run();
  assert.equal((await c.post('/auth/link', body)).status, 200);
});

test('changing address inside one IPv6 network does not give new tries', async () => {
  await client('owner');
  const bad = await keyFor(EMAIL.owner, 'wrong'), got = [];
  for (let i = 1; i <= 12; i++) { const c = await client(null); c.ip = `2001:db8:1:2::${i.toString(16)}`; got.push((await c.post('/auth/sign-in', { email: EMAIL.owner, key: bad })).status); }
  assert.deepEqual(got.slice(9), [401, 429, 429]);
});

test('one account has a limit over all addresses together', async () => {
  await client('owner');
  const bad = await keyFor(EMAIL.owner, 'wrong');
  const got = await Promise.all(Array.from({ length: 105 }, async (_, i) => { const c = await client(null); c.ip = '198.51.100.' + (i + 1); return (await c.post('/auth/sign-in', { email: EMAIL.owner, key: bad })).status; }));
  assert.deepEqual([401, 429].map((s) => got.filter((x) => x === s).length), [100, 5]);
});

test('a new password signs out every other device and keeps this one', async () => {
  const a = await client('owner'), b = await client(null);
  await b.post('/auth/sign-in', { email: EMAIL.owner, key: await keyFor(EMAIL.owner, PASSWORD) });
  const next = await keyFor(EMAIL.owner, 'new-password');
  assert.equal((await a.post('/auth/password', { key: next })).status, 200);
  assert.equal((await a.get('/auth/me')).body.user.id, 'owner');
  assert.equal((await b.get('/auth/me')).body.user, null);
  const c = await client(null);
  assert.equal((await c.post('/auth/sign-in', { email: EMAIL.owner, key: await keyFor(EMAIL.owner, PASSWORD) })).status, 401);
  assert.equal((await c.post('/auth/sign-in', { email: EMAIL.owner, key: next })).status, 200);
});

test('a password cannot be changed without signing in', async () => {
  assert.equal((await (await client(null)).post('/auth/password', { key: 'a'.repeat(64) })).status, 401);
});

test('writes from another site, without an Origin, or not as JSON are refused', async () => {
  const c = await client('owner');
  for (const headers of [{ origin: 'https://evil.example' }, { origin: null }, { origin: 'null' }])
    assert.equal((await c.call('POST', '/clubs', { name: 'x' }, headers)).status, 403);
  assert.equal((await c.call('POST', '/clubs', '{"name":"x"}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await all('select * from clubs')).length, 2);
});

test('bad input is a clear 4xx, never a crash', async () => {
  const c = await client('owner');
  assert.equal((await c.call('POST', '/clubs', '{nope')).status, 400);
  assert.equal((await c.call('POST', '/clubs', '[]')).status, 400);
  assert.equal((await c.call('POST', '/clubs', JSON.stringify({ name: 'x'.repeat(1100000) }))).status, 413);
  for (const body of [{}, { email: 1, key: 2 }, { email: 'a@b.c', key: 'short' }, { email: 'x'.repeat(500) + '@b.c', key: 'a'.repeat(64) }])
    assert.equal((await c.post('/auth/sign-in', body)).status, 422);
  assert.equal((await c.get('/nope')).status, 404);
  assert.equal((await c.call('DELETE', '/clubs', {})).status, 405);
});

test('answers are never cached and carry the safety headers', async () => {
  const res = await (await client('owner')).raw('GET', '/clubs');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('health says the database answers', async () => {
  assert.deepEqual(await (await client(null)).get('/health').then((r) => [r.status, r.body]), [200, { ok: true }]);
});

test('logs hold the route and status but no names, emails, keys or tokens', async () => {
  const c = await client('owner');
  await c.post('/clubs/1/players', { name: 'ชื่อลับ', level: 'I' });
  await c.post('/live', { token: 'secret-live-token-123' });
  await new Promise((r) => setTimeout(r, 200));
  const text = JSON.stringify(server.getLogs());
  assert.match(text, /\/clubs\/:club\/players/);
  for (const s of ['ชื่อลับ', EMAIL.owner, 'secret-live-token-123', c.cookie.split('=')[1], await keyFor(EMAIL.owner, PASSWORD), '203.0.113.7']) assert.ok(!text.includes(s), 'log leaks ' + s);
});
