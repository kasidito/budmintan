/* Runs the real Worker (worker/) on a local D1 with the real schema. Each test starts from an empty database with
   two clubs: club 1 "ก๊วนแบด" run by `owner`, club 2 "ก๊วนอื่น" run by `other`; `nobody` runs no club. */
import { createTestHarness } from 'wrangler';
import { webcrypto as crypto } from 'node:crypto';

process.env.AUTH_SECRET = 'test-secret-test-secret-test-secret-00';
export const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
let origin = '', db = null;

export const EMAIL = { owner: 'owner@example.com', other: 'other@example.com', nobody: 'nobody@example.com' };
export const PASSWORD = 'correct-horse';

/* What the browser does with a password before sending it. Fewer rounds here only to keep the tests quick. */
export async function keyFor(email, password, rounds = 1000) {
  const enc = new TextEncoder();
  const salt = await crypto.subtle.digest('SHA-256', enc.encode('budmintan:v1:' + email.trim().toLowerCase()));
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, 256);
  return Buffer.from(bits).toString('hex');
}
const sha = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

export async function start() { origin = (await server.listen()).url.origin; }
export async function stop() { await server.close(); }
export function sql(text, ...args) { const s = db.prepare(text); return args.length ? s.bind(...args) : s; }
export async function all(text, ...args) { return (await sql(text, ...args).all()).results; }
export async function one(text, ...args) { return (await all(text, ...args))[0] ?? null; }

export async function reset() {
  await server.reset();
  origin = (await server.listen()).url.origin;
  const worker = server.getWorker();
  await worker.applyD1Migrations('DB');
  db = (await worker.getEnv()).DB;
  await db.batch([
    ...Object.entries(EMAIL).map(([id, email]) => sql('insert into users (id, email) values (?, ?)', id, email)),
    sql("insert into clubs (id, name) values (1, 'ก๊วนแบด'), (2, 'ก๊วนอื่น')"),
    sql("insert into club_admins (club_id, user_id) values (1, 'owner'), (2, 'other')"),
    sql("insert into players (club_id, name, name_key) values (1,'ชิน','ชิน'),(1,'โฟล์ค','โฟล์ค'),(1,'เดือน','เดือน'),(1,'Ard','ard'),(1,'ภู','ภู'),(1,'กร','กร'),(2,'อื่น1','อื่น1'),(2,'อื่น2','อื่น2')"),
  ]);
}

/* A signed-in browser. client(null) is a visitor. */
export async function client(user) {
  const c = {
    cookie: null, ip: '203.0.113.7',
    async raw(method, path, body, headers = {}) {
      const h = { 'cf-connecting-ip': c.ip, ...headers };
      if (method !== 'GET' && !('origin' in headers)) h.origin = origin;
      if (body !== undefined && !('content-type' in headers)) h['content-type'] = 'application/json';
      if (c.cookie) h.cookie = c.cookie;
      for (const k of Object.keys(h)) if (h[k] == null) delete h[k];
      return server.fetch(origin + '/api' + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    },
    async call(method, path, body, headers) {
      const res = await c.raw(method, path, body, headers);
      const set = res.headers.get('set-cookie');
      if (set) c.cookie = /^[^=]+=;/.test(set) ? null : set.split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set };
    },
    get: (p) => c.call('GET', p), post: (p, b = {}) => c.call('POST', p, b), patch: (p, b) => c.call('PATCH', p, b),
    put: (p, b) => c.call('PUT', p, b), del: (p) => c.call('DELETE', p, {}),
  };
  if (user) {     // through the front door: a single-use link, then the cookie it gives
    await link(user, 'link-' + user);
    const r = await c.post('/auth/link', { token: ('link-' + user).padEnd(43, '0'), key: await keyFor(EMAIL[user], PASSWORD) });
    if (r.status !== 200) throw new Error('sign-in failed in the test helper: ' + r.status + ' ' + JSON.stringify(r.body));
  }
  return c;
}
export async function link(user, token, ttl = 3600e3) {
  await sql('insert into password_links (token_hash, user_id, expires_at) values (?, ?, ?)', await sha(token.padEnd(43, '0')), user, Date.now() + ttl).run();
}

/* The payload app.js builds (buildPayload): players of the club, finished matches, manual edits. */
export function night({ matches = [], players = [1, 2, 3, 4], state = {}, adjustments = [] } = {}) {
  return {
    state: { v: 4, ...state }, court_modes: ['normal', 'social'], flex: 4,
    players: players.map((id) => ({ id, level: 'I', start_mmr: 1500, career_games: 0, in_session: true, active: true, base: 0 })),
    matches, adjustments,
  };
}
export function match(seq, a = [1, 2], b = [3, 4], w = 0, more = {}) {
  return {
    seq, court: 0, mode: 'normal', a, b, w, sc: null, started_at: '2026-12-25T12:00:00.000Z', ended_at: '2026-12-25T12:15:00.000Z',
    players: [...a, ...b].map((id) => ({ id, team: a.includes(id) ? 0 : 1, won: a.includes(id) === (w === 0), before: 1500, after: a.includes(id) === (w === 0) ? 1515 : 1485 })),
    ...more,
  };
}
