#!/usr/bin/env node
/* Moves the old Supabase data into D1 (docs/MIGRATION.md, Phase 1 step 4). Reads the "Database backup" file of the paused project,
   or a JSON file with the same tables (see parse).
   node tools/import-supabase.js sql <backup> <out.sql>            turns the backup into SQL for an empty D1 database
   npx wrangler d1 execute DB --remote --file <out.sql>
   node tools/import-supabase.js check <backup> [--env=staging | --local]     compares every value of every row with the database
   Ids stay the same. Passwords, live links and accounts that run no club are left behind.
   The backup and the SQL hold emails and names: keep both outside this public repo. Nothing printed here contains them. */
'use strict';
const fs = require('fs'), zlib = require('zlib'), { execFileSync } = require('child_process');

function read(file) { const b = fs.readFileSync(file); return (b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString('utf8'); }

/* COPY table (columns) FROM stdin; tab-separated lines; \. */
const ESC = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
const field = s => s === '\\N' ? null : s.replace(/\\(.)/gs, (_, c) => ESC[c] || c);
function parse(text) {
  if (text[0] === '{') {                                 // the same tables as JSON, every value as Postgres prints it: {"public.clubs": [{"id": "1", ...}]}
    return Object.fromEntries(Object.entries(JSON.parse(text)).map(([k, rows]) => [k, { cols: rows.length ? Object.keys(rows[0]) : null, rows }]));
  }
  const tables = {}, lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^COPY ("?[\w]+"?\."?[\w]+"?) \((.*)\) FROM stdin;\r?$/.exec(lines[i]); if (!m) continue;
    const name = m[1].replace(/"/g, ''), cols = m[2].split(', ').map(c => c.replace(/"/g, '')), rows = [];
    for (i++; lines[i] !== '\\.'; i++) {
      if (i >= lines.length) throw new Error('the backup is cut off inside ' + name);
      const f = lines[i].split('\t'); if (f.length !== cols.length) throw new Error('the backup is cut off or damaged inside ' + name);
      rows.push(Object.fromEntries(cols.map((c, k) => [c, field(f[k])])));
    }
    tables[name] = { cols, rows };
  }
  return tables;
}

const num = x => { if (x == null) return null; const n = Number(x); if (!Number.isFinite(n)) throw new Error('not a number'); return n; };
const bool = x => { const n = { t: 1, true: 1, f: 0, false: 0 }[x]; if (n == null) throw new Error('not a boolean'); return n; };
const time = x => x == null ? null : new Date(x.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString();
function list(x) {                                       // {a,"b c"}
  const out = [], re = /"((?:[^"\\]|\\.)*)"|([^,{}]+)/gs; let m;
  if (!/^\{.*\}$/s.test(x)) throw new Error('not a list');
  while ((m = re.exec(x.slice(1, -1)))) out.push(m[1] != null ? m[1].replace(/\\(.)/gs, '$1') : m[2]);
  return out;
}

const KEYS = {                                           // in an order the foreign keys accept
  users: ['id'], clubs: ['id'], club_admins: ['club_id', 'user_id'], players: ['id'], sessions: ['id'], session_players: ['session_id', 'player_id'],
  matches: ['session_id', 'seq'], match_players: ['session_id', 'seq', 'player_id'], rating_adjustments: ['session_id', 'idx'], pair_rules: ['id'], client_logs: ['id'],
};
const TABLES = Object.keys(KEYS);

function convert(t) {
  const get = (name, cols) => {
    if (!t[name]) throw new Error('the backup has no ' + name);
    const gone = cols.split(' ').filter(c => t[name].cols && !t[name].cols.includes(c)); if (gone.length) throw new Error(name + ' has no column ' + gone.join(', '));
    return t[name].rows;
  };
  const clubs = get('public.clubs', 'id name created_at created_by'), admins = get('public.club_admins', 'club_id user_id created_at');
  const wanted = new Set(admins.map(a => a.user_id).concat(clubs.map(c => c.created_by)).filter(Boolean)), accounts = get('auth.users', 'id email created_at');
  const nights = get('public.sessions', 'id club_id title played_on court_count court_modes flex status state started_at ended_at');
  const clubOf = Object.fromEntries(nights.map(s => [s.id, num(s.club_id)]));
  const games = get('public.matches', 'id session_id seq court mode team_a team_b winner score_a score_b started_at ended_at'), matchOf = Object.fromEntries(games.map(m => [m.id, m]));
  const place = {};
  const state = x => { if (x == null) return null; const s = JSON.parse(x); delete s.share; return JSON.stringify(s); };
  const rows = {
    users: accounts.filter(u => wanted.has(u.id)).map(u => ({ id: u.id, email: u.email.toLowerCase(), created_at: time(u.created_at) })),
    clubs: clubs.map(c => ({ id: num(c.id), name: c.name, created_at: time(c.created_at), created_by: c.created_by })),
    club_admins: admins.map(a => ({ club_id: num(a.club_id), user_id: a.user_id, created_at: time(a.created_at) })),
    players: get('public.players', 'id club_id name level start_mmr start_sigma aliases career_games active created_at updated_at').map(p => ({
      id: num(p.id), club_id: num(p.club_id), name: p.name, name_key: p.name.toLowerCase(), level: p.level, start_mmr: num(p.start_mmr), start_sigma: num(p.start_sigma),
      aliases: JSON.stringify(list(p.aliases)), career_games: num(p.career_games), active: bool(p.active), created_at: time(p.created_at), updated_at: time(p.updated_at) })),
    sessions: nights.map(s => ({ id: num(s.id), club_id: num(s.club_id), title: s.title, played_on: s.played_on, court_count: num(s.court_count), court_modes: JSON.stringify(list(s.court_modes)),
      flex: num(s.flex), status: s.status, state: state(s.state), started_at: time(s.started_at), ended_at: time(s.ended_at) })),
    session_players: get('public.session_players', 'session_id player_id base active').map(p => ({ club_id: clubOf[p.session_id], session_id: num(p.session_id), player_id: num(p.player_id), base: num(p.base), active: bool(p.active) })),
    matches: games.map(m => ({ club_id: clubOf[m.session_id], session_id: num(m.session_id), seq: num(m.seq), court: num(m.court), mode: m.mode, team_a: JSON.stringify(list(m.team_a).map(num)), team_b: JSON.stringify(list(m.team_b).map(num)),
      winner: num(m.winner), score_a: num(m.score_a), score_b: num(m.score_b), started_at: time(m.started_at), ended_at: time(m.ended_at) })),
    match_players: get('public.match_players', 'match_id player_id team won rating_before rating_after').map(p => {
      const m = matchOf[p.match_id]; if (!m) throw new Error('a result belongs to no match');
      return { club_id: clubOf[m.session_id], session_id: num(m.session_id), seq: num(m.seq), player_id: num(p.player_id), team: num(p.team), won: bool(p.won), rating_before: num(p.rating_before), rating_after: num(p.rating_after) };
    }),
    rating_adjustments: get('public.rating_adjustments', 'id session_id player_id at_seq to_mmr').slice().sort((a, b) => a.id - b.id).map(a => {
      const idx = place[a.session_id] = (place[a.session_id] ?? -1) + 1;
      return { club_id: clubOf[a.session_id], session_id: num(a.session_id), idx, player_id: num(a.player_id), at_seq: num(a.at_seq), to_mmr: num(a.to_mmr) };
    }),
    pair_rules: get('public.pair_rules', 'id club_id a b kind').map(r => ({ id: num(r.id), club_id: num(r.club_id), a: num(r.a), b: num(r.b), kind: r.kind })),
    client_logs: get('public.client_logs', 'id created_at club_id user_id kind message detail tab app_version device').map(l => ({ ...l, id: num(l.id), club_id: num(l.club_id), created_at: time(l.created_at) })),
  };
  const left = accounts.length - rows.users.length, notes = [];
  if (left) notes.push(left + ' account(s) that run no club were left behind');
  notes.push(nights.filter(s => s.status === 'open').length + ' open night(s)');
  return { rows, notes };
}

const lit = x => x == null ? 'null' : typeof x === 'number' ? String(x) : "'" + x.replace(/'/g, "''") + "'";
function toSql(rows) {
  return TABLES.flatMap(t => rows[t].map(r => `insert into ${t} (${Object.keys(r).join(', ')}) values (${Object.values(r).map(lit).join(', ')});`)).join('\n') + '\n';
}

/* What differs, as "table key: column". Never values: they can be names. */
function compare(rows, now) {
  const out = [];
  for (const t of TABLES) {
    const key = r => KEYS[t].map(k => r[k]).join('/'), have = new Map(now[t].map(r => [key(r), r]));
    for (const r of rows[t]) {
      const h = have.get(key(r)); have.delete(key(r));
      if (!h) out.push(`${t} ${key(r)}: missing`);
      else for (const c of Object.keys(r)) if (h[c] !== r[c]) out.push(`${t} ${key(r)}: ${c}`);
    }
    for (const k of have.keys()) out.push(`${t} ${k}: extra`);
  }
  return out;
}

module.exports = { read, parse, convert, toSql, compare, TABLES };

if (require.main === module) {
  const args = process.argv.slice(2), [what, file, target] = args.filter(a => !a.startsWith('--')), env = args.find(a => a.startsWith('--env='));
  if (!file || !(what === 'check' || (what === 'sql' && target))) { console.error('usage: import-supabase.js sql <backup> <out.sql> | check <backup> [--env=staging | --local]'); process.exit(1); }
  const { rows, notes } = convert(parse(read(file)));
  notes.forEach(n => console.log(n));
  if (what === 'sql') {
    fs.writeFileSync(target, toSql(rows), { mode: 0o600 });
    TABLES.forEach(t => console.log(t.padEnd(20) + rows[t].length));
  } else {
    const cmd = TABLES.map(t => 'select * from ' + t).join('; ');
    const res = JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', args.includes('--local') ? '--local' : '--remote', '--json', ...(env ? ['--env', env.slice(6)] : []), '--command', cmd], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] }));
    const now = Object.fromEntries(TABLES.map((t, i) => [t, res[i].results])), bad = compare(rows, now);
    TABLES.forEach(t => console.log(t.padEnd(20) + String(rows[t].length).padStart(6) + ' in the backup' + String(now[t].length).padStart(7) + ' in D1'));
    bad.slice(0, 50).forEach(b => console.log('DIFF ' + b));
    console.log(bad.length ? bad.length + ' differences' : 'every value is the same');
    process.exit(bad.length ? 1 : 0);
  }
}
