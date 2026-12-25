/* Reading nights. Lists are paged so one answer stays small however many nights a club has. */
import type { Ctx } from './index';
import { playerOut } from './clubs';
import * as v from './validate';

const parse = (x: unknown) => (x == null ? null : JSON.parse(String(x)));

/* The row the app knows, without the columns only the server uses. */
export function sessionOut(r: v.Row): v.Row {
  const { save_id: _s, share_token: _t, live: _l, ...s } = r;
  return { ...s, court_modes: parse(r.court_modes), state: parse(r.state) };
}

export async function openSession(ctx: Ctx) {
  const row = await ctx.db.prepare("select * from sessions where club_id = ? and status = 'open'").bind(ctx.club).first();
  return row ? sessionOut(row) : null;
}

/* Asked every few seconds by each admin device: has the night moved on from version `rev` of night `id`? */
export async function watch(ctx: Ctx) {
  const id = v.queryInt(ctx.url, 'id', 0, 0, Number.MAX_SAFE_INTEGER), rev = v.queryInt(ctx.url, 'rev', 0, 0, 1e9);
  const now = await ctx.db.prepare("select id, rev from sessions where club_id = ? and status = 'open'").bind(ctx.club).first<{ id: number; rev: number }>();
  if (now ? now.id === id && now.rev === rev : !id) return { changed: false };
  const row = await ctx.db.prepare('select * from sessions where club_id = ? and id = ?').bind(ctx.club, now?.id ?? id).first();
  return { changed: true, session: row && sessionOut(row) };
}

/* The + keeps SQLite off the (club_id, player_id) index: with it, one page read every match the club ever played. */
async function childRows(ctx: Ctx, ids: number[], full: boolean) {
  const q = (table: string, order: string) => ctx.db.prepare(
    `select * from ${table} where +club_id = ?1 and session_id in (select value from json_each(?2)) order by ${order}`).bind(ctx.club, JSON.stringify(ids));
  const rs = await ctx.db.batch<v.Row>([q('matches', 'session_id, seq'), q('match_players', 'session_id, seq, player_id'),
    ...(full ? [q('session_players', 'session_id, player_id'), q('rating_adjustments', 'session_id, idx')] : [])]);
  const byMatch = new Map<string, v.Row[]>();
  const matches = rs[0]!.results.map(({ club_id: _, ...m }) => {
    const people: v.Row[] = [];
    byMatch.set(m.session_id + ':' + m.seq, people);
    return { ...m, team_a: parse(m.team_a), team_b: parse(m.team_b), match_players: people };
  });
  for (const p of rs[1]!.results)
    byMatch.get(p.session_id + ':' + p.seq)?.push({ player_id: p.player_id, won: p.won === 1, rating_before: p.rating_before, rating_after: p.rating_after });
  return { matches, ...(full ? { session_players: rs[2]!.results.map((r) => ({ ...r, active: r.active === 1 })), rating_adjustments: rs[3]!.results } : {}) };
}

/* Nights in one answer. Measured on Workers Free (10 ms CPU), nights of 24 people and 40 matches:
   10 nights take about 6 ms (7 with full=1), 25 take 11, 50 take 21. */
const PAGE = 10;

/* Closed nights, newest first, one page at a time (`after` = the last id seen). */
export async function days(ctx: Ctx) {
  const limit = v.queryInt(ctx.url, 'limit', PAGE, 1, PAGE), after = v.queryInt(ctx.url, 'after', 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = (await ctx.db.prepare(`select id, title, played_on, ended_at, state from sessions where club_id = ?1 and status = 'closed'
      and (?2 = 0 or (played_on, id) < (select played_on, id from sessions where id = ?2 and club_id = ?1)) order by played_on desc, id desc limit ?3`)
    .bind(ctx.club, after, limit + 1).all()).results;
  const more = rows.length > limit, page = rows.slice(0, limit);
  return { sessions: page.map((r) => ({ ...r, state: parse(r.state) })), ...(await childRows(ctx, page.map((r) => Number(r.id)), false)), next: more ? page.at(-1)!.id : null };
}

/* Every night, oldest first, one page at a time (`after` = the last id seen); full=1 adds what a backup needs. */
export async function nights(ctx: Ctx) {
  const limit = v.queryInt(ctx.url, 'limit', PAGE, 1, PAGE), full = ctx.url.searchParams.get('full') === '1';
  const rows = (await ctx.db.prepare(`select ${full ? '*' : 'id, played_on, status'} from sessions where club_id = ? and id > ? order by id limit ?`)
    .bind(ctx.club, v.queryInt(ctx.url, 'after', 0, 0, Number.MAX_SAFE_INTEGER), limit + 1).all()).results;
  const more = rows.length > limit, page = rows.slice(0, limit);
  return { sessions: full ? page.map(sessionOut) : page, ...(await childRows(ctx, page.map((r) => Number(r.id)), full)), next: more ? page.at(-1)!.id : null };
}

export async function exportClub(ctx: Ctx) {
  const [club, players, rules] = await ctx.db.batch<v.Row>([
    ctx.db.prepare('select id, name, created_at from clubs where id = ?').bind(ctx.club),
    ctx.db.prepare('select * from players where club_id = ? order by id').bind(ctx.club),
    ctx.db.prepare('select id, a, b, kind from pair_rules where club_id = ? order by id').bind(ctx.club),
  ]);
  return { club: club!.results[0], players: players!.results.map(playerOut), pair_rules: rules!.results };
}

/* Public: tonight's trimmed picture for whoever holds the night's secret link. */
export async function live(ctx: Ctx) {
  const t = ctx.body.token;
  if (typeof t !== 'string' || !/^[\w-]{16,64}$/.test(t)) return null;
  const row = await ctx.db.prepare("select c.name as club, s.title, s.live from sessions s join clubs c on c.id = s.club_id where s.share_token = ? and s.status = 'open'")
    .bind(t).first();
  return row && { club: row.club, title: row.title, live: parse(row.live) };
}
export async function health(ctx: Ctx) { await ctx.db.prepare('select 1').first(); return { ok: true }; }
