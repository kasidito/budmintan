/* The real app for the UI suites: the site and the Worker as they are deployed, on a local D1 with the real schema.
     const app = await start();      app.base is its address
     await app.reset();              an empty club with 13 members, run by admin@example.com / correct-horse
     await app.db();                 every table, as the app's rows look
     await app.sql('…', …args)       run a statement, returns its rows                                          */
const { webcrypto } = require('crypto');
const NAMES = ['ชิน', 'โฟล์ค', 'เดือน', 'นัทซ้าย', 'เปตอง', 'ป๊อป', 'Ard', 'ภู', 'กร', 'ตรัย', 'บีม', 'Yiip', 'ตั้ง'];
const TABLES = ['client_logs', 'pair_rules', 'rating_adjustments', 'match_players', 'matches', 'session_players', 'sessions', 'players', 'club_invites', 'club_admins', 'clubs', 'login_failures', 'password_links', 'auth_sessions', 'users'];
const sha = async s => Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

exports.start = async function () {
  process.env.AUTH_SECRET = 'test-secret-test-secret-test-secret-00';
  process.env.WRANGLER_SEND_METRICS = 'false';
  const { createTestHarness } = await import('wrangler');
  const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
  const base = (await server.listen()).url.origin.replace('127.0.0.1', 'localhost') + '/';
  const worker = server.getWorker();
  await worker.applyD1Migrations('DB');
  const D = (await worker.getEnv()).DB;
  const sql = async (text, ...args) => { const s = D.prepare(text); return (await (args.length ? s.bind(...args) : s).all()).results; };

  /* a link that sets a password, as another admin would make it; returns what goes after # */
  async function passwordLink(userId, ttl = 3600e3) {
    const token = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    await sql('insert into password_links (token_hash, user_id, expires_at) values (?, ?, ?)', await sha(token), userId, Date.now() + ttl);
    return 'password=' + token;
  }
  async function inviteLink(email, club = 1, by = 'u1') {
    const token = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    await sql('insert into club_invites (token_hash, club_id, email, invited_by, expires_at) values (?, ?, ?, ?, ?)', await sha(token), club, email, by, Date.now() + 86400e3);
    return 'invite=' + token;
  }
  async function setPassword(email, password) {
    const enc = new TextEncoder(), [u] = await sql('select id from users where email = ?', email);
    const salt = await webcrypto.subtle.digest('SHA-256', enc.encode('budmintan:v1:' + email));
    const k = await webcrypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const key = Buffer.from(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, k, 256)).toString('hex');
    const token = (await passwordLink(u.id)).split('=')[1], url = base.slice(0, -1);
    const r = await server.fetch(url + '/api/auth/link', { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ token, key }) });
    if (r.status !== 200) throw new Error('setPassword: ' + r.status + ' ' + await r.text());
    const [row] = await sql('select pw_salt, pw_hash from users where id = ?', u.id);
    await sql('delete from auth_sessions where user_id = ?', u.id);
    return row;
  }
  let admin = null;                  // the hash of the admin's password, made once through the front door
  async function reset() {
    await D.batch([...TABLES.map(t => D.prepare('delete from ' + t)), D.prepare('delete from sqlite_sequence')]);
    await D.batch([
      D.prepare("insert into users (id, email, pw_salt, pw_hash) values ('u1', 'admin@example.com', ?, ?)").bind(admin && admin.pw_salt, admin && admin.pw_hash),
      D.prepare("insert into clubs (id, name) values (1, 'ก๊วนแบด')"),
      D.prepare("insert into club_admins (club_id, user_id) values (1, 'u1')"),
      ...NAMES.map(n => D.prepare('insert into players (club_id, name, name_key) values (1, ?, ?)').bind(n, n.toLowerCase())),
    ]);
    if (!admin) admin = await setPassword('admin@example.com', 'correct-horse');
  }
  async function db() {
    const rs = await D.batch(TABLES.map(t => D.prepare('select * from ' + t))), d = {}, j = x => x == null ? null : JSON.parse(x);
    TABLES.forEach((t, i) => { d[t] = rs[i].results; });
    d.players = d.players.map(p => ({ ...p, aliases: j(p.aliases), active: p.active === 1 })).sort((a, b) => a.id - b.id);
    d.sessions = d.sessions.map(s => ({ ...s, state: j(s.state), live: j(s.live), court_modes: j(s.court_modes) }));
    d.session_players = d.session_players.map(s => ({ ...s, active: s.active === 1 }));
    d.matches = d.matches.map(m => ({ ...m, id: m.session_id + ':' + m.seq, team_a: j(m.team_a), team_b: j(m.team_b) }));
    d.match_players = d.match_players.map(m => ({ ...m, match_id: m.session_id + ':' + m.seq, won: m.won === 1 }));
    return d;
  }
  await reset();
  return { base, sql, db, reset, passwordLink, inviteLink, setPassword, close: () => server.close() };
};
