// tools/import-supabase.js: a made-up Supabase backup goes into the real D1 schema and every value is compared.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const I = require('../tools/import-supabase.js');

const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', U3 = '33333333-3333-4333-8333-333333333333';
const copy = (table, cols, rows) => `COPY ${table} (${cols}) FROM stdin;\n${rows.map(r => r.join('\t')).join('\n')}${rows.length ? '\n' : ''}\\.\n\n`;
const T = '2026-10-20 12:30:45.123456+00';
const STATE = JSON.stringify({ v: 4, share: 'old-link', done: [], title: 'line\nbreak "q" \\ ไทย' }).replace(/\\/g, '\\\\');
function backup(over = {}) {
  const t = {
    'auth.users': ['id, email, encrypted_password, created_at', [[U1, 'Owner@Example.com', '$2a$10$secret', T], [U2, 'second@example.com', '$2a$10$secret', T], [U3, 'stranger@example.com', '$2a$10$secret', T]]],
    'public.clubs': ['id, name, created_at, created_by', [['1', "ก๊วน O'Neil", T, U1], ['3', 'อีกก๊วน', T, '\\N']]],
    'public.club_admins': ['club_id, user_id, created_at', [['1', U1, T], ['3', U2, T]]],
    'public.players': ['id, name, level, start_mmr, career_games, active, created_at, updated_at, club_id, start_sigma, aliases', [
      ['1', 'ชิน', 'I', '1512', '40', 't', T, T, '1', '61.25', '{ชินจัง,"a b","c,d","q\\\\"x","NULL"}'], ['2', 'Ard ซ้าย', 'B', '1200', '0', 'f', T, T, '1', '\\N', '{}'],
      ['5', 'back\\\\slash', 'N', '1350', '3', 't', T, T, '1', '\\N', '{}'], ['7', 'tab\\there', 'A', '1650', '3', 't', T, T, '1', '100', '{}'], ['8', 'ชิน', 'P', '1800', '0', 't', T, T, '3', '\\N', '{}']]],
    'public.sessions': ['id, title, played_on, court_count, court_modes, flex, status, state, started_at, ended_at, sheet_exported_at, updated_at, club_id, live, share_token', [
      ['10', 'คืนแรก', '2026-10-20', '2', '{normal,competitive}', '4', 'closed', '\\N', T, '2026-10-20 15:00:00+00', '\\N', T, '1', '\\N', '\\N'],
      ['12', 'เปิดอยู่', '2026-10-27', '1', '{social}', '0', 'open', STATE, T, '\\N', '\\N', T, '1', '{"done": 1}', 'old-link']]],
    'public.session_players': ['session_id, player_id, base, active, joined_at', [['10', '1', '0', 't', T], ['10', '2', '1', 'f', T], ['10', '5', '0', 't', T], ['10', '7', '0', 't', T]]],
    'public.matches': ['id, session_id, seq, court, mode, team_a, team_b, winner, started_at, ended_at, created_at, score_a, score_b', [
      ['91', '10', '1', '0', 'normal', '{1,2}', '{5,7}', '1', '\\N', '2026-10-20 13:00:00.5+00', T, '\\N', '\\N'],
      ['95', '10', '2', '1', 'social', '{1,5}', '{2,7}', '0', '2026-10-20 13:01:00+00', '2026-10-20 13:20:00+00', T, '21', '0']]],
    'public.match_players': ['match_id, player_id, team, won, rating_before, rating_after', [
      ['91', '1', '0', 'f', '1500.00', '1485.25'], ['91', '2', '0', 'f', '1200.00', '1190.10'], ['91', '5', '1', 't', '1350.00', '1360.00'], ['91', '7', '1', 't', '1650.00', '1660.00'],
      ['95', '1', '0', 't', '1485.25', '1512.00'], ['95', '5', '0', 't', '1360.00', '1370.00'], ['95', '2', '1', 'f', '\\N', '\\N'], ['95', '7', '1', 'f', '1660.00', '1650.00']]],
    'public.rating_adjustments': ['id, session_id, player_id, at_seq, to_mmr, created_at', [['9', '10', '7', '2', '1650', T], ['4', '10', '5', '0', '1350', T]]],
    'public.pair_rules': ['id, club_id, a, b, kind, created_at', [['3', '1', '5', '1', 'apart', T]]],
    'public.client_logs': ['id, created_at, club_id, user_id, kind, message, detail, tab, app_version, device', [['2', T, '1', U1, 'error', 'boom', 'at x\\nat y', 'play', '1', 'iPad']]],
    'public.admins': ['user_id, created_at', []],
    ...over,
  };
  return '--\n-- PostgreSQL database cluster dump\n--\n\nCREATE FUNCTION x() RETURNS void AS $$ COPY nothing $$;\n' + Object.entries(t).map(([k, [c, r]]) => copy(k, c, r)).join('') + '-- done\n';
}
function load(text) {
  const db = new DatabaseSync(':memory:');
  db.exec('pragma foreign_keys = on'); db.exec(fs.readFileSync(path.join(__dirname, '../d1/migrations/0001_init.sql'), 'utf8'));
  const { rows, notes } = I.convert(I.parse(text)); db.exec(I.toSql(rows));
  const all = q => db.prepare(q).all().map(r => ({ ...r }));
  return { db, rows, notes, all, one: q => all(q)[0] };
}

test('ids, names, ratings and results arrive unchanged', () => {
  const { all, one } = load(backup());
  assert.deepEqual(one('select * from players where id = 1'), { id: 1, club_id: 1, name: 'ชิน', name_key: 'ชิน', level: 'I', start_mmr: 1512, start_sigma: 61.25, aliases: '["ชินจัง","a b","c,d","q\\"x","NULL"]', career_games: 40, active: 1, created_at: '2026-10-20T12:30:45.123Z', updated_at: '2026-10-20T12:30:45.123Z' });
  assert.deepEqual(all('select id, name, name_key, active, start_sigma from players where id in (2, 5, 7)'), [
    { id: 2, name: 'Ard ซ้าย', name_key: 'ard ซ้าย', active: 0, start_sigma: null }, { id: 5, name: 'back\\slash', name_key: 'back\\slash', active: 1, start_sigma: null }, { id: 7, name: 'tab\there', name_key: 'tab\there', active: 1, start_sigma: 100 }]);
  assert.equal(one('select name from clubs where id = 1').name, "ก๊วน O'Neil");
  assert.deepEqual(all('select session_id, seq, court, mode, team_a, team_b, winner, score_a, score_b, started_at, ended_at, club_id from matches'), [
    { session_id: 10, seq: 1, court: 0, mode: 'normal', team_a: '[1,2]', team_b: '[5,7]', winner: 1, score_a: null, score_b: null, started_at: null, ended_at: '2026-10-20T13:00:00.500Z', club_id: 1 },
    { session_id: 10, seq: 2, court: 1, mode: 'social', team_a: '[1,5]', team_b: '[2,7]', winner: 0, score_a: 21, score_b: 0, started_at: '2026-10-20T13:01:00.000Z', ended_at: '2026-10-20T13:20:00.000Z', club_id: 1 }]);
  assert.deepEqual(all('select * from match_players where seq = 2 and player_id in (1, 2)'), [
    { club_id: 1, session_id: 10, seq: 2, player_id: 1, team: 0, won: 1, rating_before: 1485.25, rating_after: 1512 }, { club_id: 1, session_id: 10, seq: 2, player_id: 2, team: 1, won: 0, rating_before: null, rating_after: null }]);
  assert.deepEqual(all('select idx, player_id, at_seq, to_mmr from rating_adjustments'), [{ idx: 0, player_id: 5, at_seq: 0, to_mmr: 1350 }, { idx: 1, player_id: 7, at_seq: 2, to_mmr: 1650 }]);
  assert.deepEqual(all('select * from pair_rules'), [{ id: 3, club_id: 1, a: 5, b: 1, kind: 'apart' }]);
  assert.equal(one('select detail from client_logs').detail, 'at x\nat y');
});
test('an open night keeps its state but not the old live link', () => {
  const { one } = load(backup()), s = one('select * from sessions where id = 12');
  assert.deepEqual([s.status, s.court_modes, s.flex, s.live, s.share_token, s.rev, s.save_id, s.played_on], ['open', '["social"]', 0, null, null, 1, null, '2026-10-27']);
  assert.deepEqual(JSON.parse(s.state), { v: 4, done: [], title: 'line\nbreak "q" \\ ไทย' });
});
test('only admins come along, with no password', () => {
  const { all, notes } = load(backup()), out = I.toSql(I.convert(I.parse(backup())).rows);
  assert.deepEqual(all('select id, email, pw_salt, pw_hash from users'), [{ id: U1, email: 'owner@example.com', pw_salt: null, pw_hash: null }, { id: U2, email: 'second@example.com', pw_salt: null, pw_hash: null }]);
  assert.equal(/\$2a\$|stranger/.test(out), false);
  assert.match(notes.join('\n'), /1 account/); assert.equal(/@/.test(notes.join('\n')), false);
});
test('new rows get ids after the old ones', () => {
  const { db } = load(backup()); db.exec("insert into players (club_id, name, name_key) values (1, 'new', 'new')");
  assert.equal(db.prepare("select id from players where name = 'new'").get().id, 9);
});
test('the same tables as JSON give the same rows', () => {
  const t = Object.fromEntries(Object.entries(I.parse(backup())).map(([k, v]) => [k, v.rows.map(r => ({ ...r, ...(r.active ? { active: r.active === 't' ? 'true' : 'false' } : {}), ...(r.won ? { won: r.won === 't' ? 'true' : 'false' } : {}) }))]));
  assert.deepEqual(I.convert(I.parse(JSON.stringify(t))).rows, I.convert(I.parse(backup())).rows);
});
test('a gzipped backup reads the same', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'imp-')), 'b.gz'); fs.writeFileSync(f, zlib.gzipSync(backup()));
  assert.equal(I.read(f), backup());
});
test('the comparison finds a single changed value, a missing row and an extra row', () => {
  const { db, rows, all } = load(backup());
  const now = () => Object.fromEntries(I.TABLES.map(t => [t, all('select * from ' + t)]));
  assert.deepEqual(I.compare(rows, now()), []);
  db.exec('update match_players set rating_after = 1512.01 where seq = 2 and player_id = 1'); assert.deepEqual(I.compare(rows, now()), ['match_players 10/2/1: rating_after']);
  db.exec('update match_players set rating_after = 1512 where seq = 2 and player_id = 1; delete from pair_rules'); assert.deepEqual(I.compare(rows, now()), ['pair_rules 3: missing']);
  db.exec("insert into pair_rules values (3, 1, 5, 1, 'apart'); insert into clubs (id, name) values (4, 'x')"); assert.deepEqual(I.compare(rows, now()), ['clubs 4: extra']);
});
test('a backup that is cut off, or lacks a table or column, is refused', () => {
  const b = backup();
  assert.throws(() => I.parse(b.slice(0, b.indexOf('\\.', b.indexOf('public.matches ')))), /cut off/);
  assert.throws(() => I.convert(I.parse(b.replace(/COPY public\.players /, 'COPY public.playerz '))), /public\.players/);
  assert.throws(() => I.convert(I.parse(b.replace('start_sigma', 'sigma_x'))), /start_sigma/);
});
