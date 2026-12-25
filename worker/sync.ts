/* Writing a night. Everything of one save goes in one db.batch(): it all lands or none of it does.
   The first statement takes the night (open, this club, the version the device last saw) and stamps the save's id;
   the others only act while that stamp is there. So a save that was refused writes nothing, and a save sent twice
   writes nothing the second time. Only rows that changed are written: D1 Free counts written rows. */
import { ApiError, invalid, notOpen } from './http';
import type { Ctx } from './index';
import { sessionOut } from './read';
import * as v from './validate';

const written = (rs: D1Result[]) => rs.reduce((n, r) => n + (r.meta.rows_written ?? 0), 0);
const bangkokToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

function courts(x: unknown): string[] { return v.list(x, 'court_modes', 10, 1).map((m) => v.oneOf(m, 'court_modes', v.MODES)); }

export async function createSession(ctx: Ctx) {
  const modes = courts(ctx.body.court_modes);
  const row = await ctx.db.prepare('insert into sessions (club_id, title, played_on, court_count, court_modes, flex) values (?, ?, ?, ?, ?, ?) returning *')
    .bind(ctx.club, v.text(ctx.body.title, 'title', 200), bangkokToday(), modes.length, JSON.stringify(modes), v.int(ctx.body.flex, 'flex', 0, 100)).first();
  return sessionOut(row!);
}
export async function retitleSession(ctx: Ctx) {
  const row = await ctx.db.prepare("update sessions set title = ?, played_on = ?, started_at = ?, rev = rev + 1 where id = ? and club_id = ? and status = 'open' returning *")
    .bind(v.text(ctx.body.title, 'title', 200), v.date(ctx.body.played_on, 'played_on'), new Date().toISOString(), ctx.id, ctx.club).first();
  if (!row) throw notOpen();
  return sessionOut(row);
}
export async function setLive(ctx: Ctx) {
  const t = ctx.body.share_token;
  if (t != null && (typeof t !== 'string' || !/^[\w-]{16,64}$/.test(t))) throw invalid('share_token');
  const token = t ?? null, live = token ? JSON.stringify(v.object(ctx.body.live, 'live')) : null;
  await ctx.db.prepare("update sessions set share_token = ?1, live = ?2 where id = ?3 and club_id = ?4 and status = 'open' and (share_token is not ?1 or live is not ?2)")
    .bind(token, live, ctx.id, ctx.club).run();
  return { ok: true };
}

function cleanMatches(x: unknown) {
  return v.list(x, 'matches', 500).map((raw, i) => {
    const m = v.object(raw, 'match'), a = v.pair(m.a, 'team'), b = v.pair(m.b, 'team'), four = [...a, ...b];
    v.unique(four, 'team');
    if (m.seq !== i + 1) throw invalid('seq');
    const w = v.int(m.w, 'winner', 0, 1), sc = m.sc == null ? null : v.list(m.sc, 'score', 2, 2).map((n) => v.int(n, 'score', 0, 99));
    const people = v.list(m.players, 'match_players', 4, 4).map((p) => {
      const o = v.object(p, 'match_players'), id = v.id(o.id), team = a.includes(id) ? 0 : 1;
      if (!four.includes(id)) throw invalid('match_players');
      return { id, team, won: team === w ? 1 : 0, before: v.rating(o.before, 'rating'), after: v.rating(o.after, 'rating') };
    });
    v.unique(people.map((p) => p.id), 'match_players');
    return {
      seq: i + 1, court: v.int(m.court, 'court', 0, 20), mode: v.oneOf(m.mode, 'mode', v.MODES), a: JSON.stringify(a), b: JSON.stringify(b), w,
      sa: sc?.[0] ?? null, sb: sc?.[1] ?? null, started: v.time(m.started_at, 'started_at'), ended: v.time(m.ended_at, 'ended_at'), people,
    };
  });
}
function cleanPlayers(x: unknown) {
  const out = v.list(x, 'players', 1000).map((raw) => {
    const p = v.object(raw, 'player');
    return {
      id: v.id(p.id), level: v.oneOf(p.level, 'level', v.LEVELS), mmr: v.int(p.start_mmr, 'start_mmr', -9999, 99999), games: v.int(p.career_games, 'career_games', 0, 1e6),
      here: v.bool(p.in_session, 'in_session') ? 1 : 0, active: v.bool(p.active, 'active') ? 1 : 0, base: v.int(p.base, 'base', 0, 1000),
    };
  });
  v.unique(out.map((p) => p.id), 'players');
  return out;
}

/* Why the first statement of a save matched nothing. Returns the version when this very save had already landed. */
function outcome(row: { status: string; rev: number; save_id: string | null } | undefined, saveId: string, done: 'open' | 'closed'): number {
  if (row?.save_id === saveId && row.status === done) return row.rev;
  if (row?.status !== 'open') throw notOpen();
  throw new ApiError(409, 'changed_elsewhere', 'CONFLICT', { rev: row.rev });
}

export async function sync(ctx: Ctx) {
  const { db, body, club, id: sid } = ctx;
  const rev = v.int(body.rev, 'rev', 1, 1e9), saveId = v.saveId(body.save_id), modes = courts(body.court_modes), state = v.object(body.state, 'state');
  const matches = cleanMatches(body.matches), people = cleanPlayers(body.players);
  const edits = v.list(body.adjustments, 'adjustments', 20_000).map((raw, i) => {
    const a = v.object(raw, 'adjustment');
    return { idx: i, id: v.id(a.id), at: v.int(a.at, 'at', 0, 500), to: v.int(a.to, 'to', -9999, 99999) };
  });
  const flex = v.int(body.flex, 'flex', 0, 100);
  const jPeople = JSON.stringify(people), jMatches = JSON.stringify(matches.map(({ people: _, ...m }) => m)), jEdits = JSON.stringify(edits);
  const jMatchPeople = JSON.stringify(matches.flatMap((m) => m.people.map((p) => ({ seq: m.seq, ...p }))));
  // ?1 night, ?2 club, ?3 save id, ?4 rows as JSON
  const mine = "exists (select 1 from sessions where id = ?1 and club_id = ?2 and save_id = ?3 and status = 'open')";
  const step = (sql: string, rows: string | number) => db.prepare(sql).bind(sid, club, saveId, rows);

  const rs = await db.batch<Record<string, unknown>>([
    db.prepare(`update sessions set state = ?5, court_count = ?6, court_modes = ?7, flex = ?8, rev = rev + 1, save_id = ?3
                where id = ?1 and club_id = ?2 and status = 'open' and rev = ?4 and save_id is not ?3 returning rev`)
      .bind(sid, club, saveId, rev, JSON.stringify(state), modes.length, JSON.stringify(modes), flex),

    // +club_id: look each player up by id, not every player of the club for every person here
    step(`update players set level = r.level, start_mmr = r.mmr, career_games = r.games, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          from (select value ->> 'id' as id, value ->> 'level' as level, value ->> 'mmr' as mmr, value ->> 'games' as games from json_each(?4)) r
          where players.id = r.id and +players.club_id = ?2 and ${mine}
            and (players.level <> r.level or players.start_mmr <> r.mmr or players.career_games <> r.games)`, jPeople),

    step(`delete from session_players where session_id = ?1 and club_id = ?2 and ${mine}
          and player_id not in (select value ->> 'id' from json_each(?4) where value ->> 'here' = 1)`, jPeople),
    step(`insert into session_players (club_id, session_id, player_id, base, active)
          select ?2, ?1, value ->> 'id', value ->> 'base', value ->> 'active' from json_each(?4) where value ->> 'here' = 1 and ${mine}
          on conflict (session_id, player_id) do update set base = excluded.base, active = excluded.active
          where base <> excluded.base or active <> excluded.active`, jPeople),

    step(`delete from matches where session_id = ?1 and club_id = ?2 and seq > ?4 and ${mine}`, matches.length),    // takes its match_players with it
    step(`insert into matches (club_id, session_id, seq, court, mode, team_a, team_b, winner, score_a, score_b, started_at, ended_at)
          select ?2, ?1, value ->> 'seq', value ->> 'court', value ->> 'mode', value ->> 'a', value ->> 'b', value ->> 'w', value ->> 'sa', value ->> 'sb', value ->> 'started',
                 coalesce(value ->> 'ended', value ->> 'started', (select started_at from sessions where id = ?1))
            from json_each(?4) where ${mine}
          on conflict (session_id, seq) do update set court = excluded.court, mode = excluded.mode, team_a = excluded.team_a, team_b = excluded.team_b, winner = excluded.winner,
            score_a = excluded.score_a, score_b = excluded.score_b, started_at = excluded.started_at, ended_at = excluded.ended_at
          where (court, mode, team_a, team_b, winner, score_a, score_b, started_at, ended_at) is not
            (excluded.court, excluded.mode, excluded.team_a, excluded.team_b, excluded.winner, excluded.score_a, excluded.score_b, excluded.started_at, excluded.ended_at)`, jMatches),

    step(`delete from match_players where session_id = ?1 and club_id = ?2 and ${mine}
          and (seq, player_id) not in (select value ->> 'seq', value ->> 'id' from json_each(?4))`, jMatchPeople),
    step(`insert into match_players (club_id, session_id, seq, player_id, team, won, rating_before, rating_after)
          select ?2, ?1, value ->> 'seq', value ->> 'id', value ->> 'team', value ->> 'won', value ->> 'before', value ->> 'after' from json_each(?4) where ${mine}
          on conflict (session_id, seq, player_id) do update set team = excluded.team, won = excluded.won, rating_before = excluded.rating_before, rating_after = excluded.rating_after
          where (team, won, rating_before, rating_after) is not (excluded.team, excluded.won, excluded.rating_before, excluded.rating_after)`, jMatchPeople),

    step(`delete from rating_adjustments where session_id = ?1 and club_id = ?2 and idx >= ?4 and ${mine}`, edits.length),
    step(`insert into rating_adjustments (club_id, session_id, idx, player_id, at_seq, to_mmr)
          select ?2, ?1, value ->> 'idx', value ->> 'id', value ->> 'at', value ->> 'to' from json_each(?4) where ${mine}
          on conflict (session_id, idx) do update set player_id = excluded.player_id, at_seq = excluded.at_seq, to_mmr = excluded.to_mmr
          where (player_id, at_seq, to_mmr) is not (excluded.player_id, excluded.at_seq, excluded.to_mmr)`, jEdits),

    db.prepare('select status, rev, save_id from sessions where id = ? and club_id = ?').bind(sid, club),
  ]);
  ctx.written = written(rs);
  const now = rs.at(-1)!.results[0] as { status: string; rev: number; save_id: string | null } | undefined;
  const took = rs[0]!.results.length > 0;
  return { rev: took ? now!.rev : outcome(now, saveId, 'open'), written: ctx.written };
}

export async function close(ctx: Ctx) {
  const { db, body, club, id: sid } = ctx, rev = v.int(body.rev, 'rev', 1, 1e9), saveId = v.saveId(body.save_id);
  const carry = v.list(body.players, 'players', 1000).map((raw) => {
    const p = v.object(raw, 'player');
    return { id: v.id(p.id), mmr: v.int(p.start_mmr, 'start_mmr', -9999, 99999), sigma: v.rating(p.start_sigma, 'start_sigma'), games: v.int(p.career_games, 'career_games', 0, 1e6) };
  });
  v.unique(carry.map((p) => p.id), 'players');
  const rs = await db.batch<Record<string, unknown>>([
    db.prepare(`update sessions set status = 'closed', ended_at = ?5, played_on = ?6, state = null, live = null, share_token = null, rev = rev + 1, save_id = ?3
                where id = ?1 and club_id = ?2 and status = 'open' and rev = ?4 returning rev`).bind(sid, club, saveId, rev, new Date().toISOString(), bangkokToday()),
    // changes() is the number of rows the statement above touched: the ratings move only together with the closing
    db.prepare(`update players set start_mmr = r.mmr, start_sigma = r.sigma, career_games = r.games, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                from (select value ->> 'id' as id, value ->> 'mmr' as mmr, value ->> 'sigma' as sigma, value ->> 'games' as games from json_each(?1)) r
                where players.id = r.id and +players.club_id = ?2 and changes() > 0`).bind(JSON.stringify(carry), club),
    db.prepare('select status, rev, save_id from sessions where id = ? and club_id = ?').bind(sid, club),
  ]);
  ctx.written = written(rs);
  const now = rs[2]!.results[0] as { status: string; rev: number; save_id: string | null } | undefined;
  return { rev: rs[0]!.results.length ? now!.rev : outcome(now, saveId, 'closed') };
}

/* A day finished in the old single-page app: names only, no ratings. */
export async function importDay(ctx: Ctx) {
  const { db, body, club } = ctx, saveId = v.saveId(body.save_id), title = v.text(body.title, 'title', 200), day = v.object(body.day, 'day');
  const matches = v.list(body.matches, 'matches', 500).map((raw) => {
    const m = v.object(raw, 'match'), a = v.pair(m.a, 'team'), b = v.pair(m.b, 'team');
    v.unique([...a, ...b], 'team');
    return { seq: v.int(m.seq, 'seq', 1, 1000), mode: v.oneOf(m.mode, 'mode', v.MODES), a, b, w: v.int(m.w, 'winner', 0, 1) };
  });
  v.unique(matches.map((m) => m.seq), 'seq');
  // Sent twice, the second one finds the night already there and adds nothing.
  const ended = v.time(body.ended_at, 'ended_at') ?? new Date().toISOString(), sid = '(select max(id) from sessions where club_id = ?1 and save_id = ?2)';
  const rs = await db.batch<{ id: number }>([
    db.prepare(`insert into sessions (club_id, title, played_on, court_count, court_modes, status, ended_at, state, save_id)
                select ?1, ?2, ?3, 3, '["normal","normal","normal"]', 'closed', ?4, ?5, ?6
                 where not exists (select 1 from sessions where club_id = ?1 and save_id = ?6)`)
      .bind(club, title, bangkokToday(), ended, JSON.stringify({ importedDay: day }), saveId),
    db.prepare(`insert into matches (club_id, session_id, seq, court, mode, team_a, team_b, winner, ended_at)
                select ?1, ${sid}, value ->> 'seq', 0, value ->> 'mode', value ->> 'a', value ->> 'b', value ->> 'w', ?4 from json_each(?3) where true on conflict do nothing`)
      .bind(club, saveId, JSON.stringify(matches), ended),
    db.prepare(`insert into match_players (club_id, session_id, seq, player_id, team, won)
                select ?1, ${sid}, value ->> 'seq', value ->> 'id', value ->> 'team', value ->> 'won' from json_each(?3) where true on conflict do nothing`)
      .bind(club, saveId, JSON.stringify(matches.flatMap((m) => [m.a, m.b].flatMap((t, team) => t.map((id) => ({ seq: m.seq, id, team, won: team === m.w ? 1 : 0 })))))),
    db.prepare('select id from sessions where club_id = ? and save_id = ?').bind(club, saveId),
  ]);
  return rs[3]!.results[0]!.id;
}
