/* Clubs, their members, pair rules, admins, and the error log. ctx.club has already been checked by worker/index.ts. */
import { ApiError, forbidden, invalid, refused } from './http';
import { requireUser, sha256 } from './access';
import { INVITE_MS, LIVE_INVITE, RESET_MS, randomToken } from './auth';
import type { Ctx } from './index';
import * as v from './validate';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export async function myClubs(ctx: Ctx) {
  const user = requireUser(ctx.user);
  return (await ctx.db.prepare('select c.id, c.name from club_admins a join clubs c on c.id = a.club_id where a.user_id = ? order by c.id').bind(user.id).all()).results;
}
export async function createClub(ctx: Ctx) {
  const user = requireUser(ctx.user);
  if (!user.clubs.length) throw forbidden('only club admins can create clubs');
  const [made] = await ctx.db.batch<{ id: number }>([
    ctx.db.prepare('insert into clubs (name, created_by) values (?, ?) returning id').bind(v.text(ctx.body.name, 'name', 60), user.id),
    ctx.db.prepare('insert into club_admins (club_id, user_id) values (last_insert_rowid(), ?)').bind(user.id),
  ]);
  return made?.results[0]?.id;
}
export async function renameClub(ctx: Ctx) {
  await ctx.db.prepare('update clubs set name = ? where id = ?').bind(v.text(ctx.body.name, 'name', 60), ctx.club).run();
  return { ok: true };
}
export async function leaveClub(ctx: Ctx) {
  const user = requireUser(ctx.user);
  if (user.clubs.length <= 1) throw refused('only_club');
  const r = await ctx.db.prepare(         // the counts are read in the same statement: two admins leaving together cannot both go
    `delete from club_admins where club_id = ?1 and user_id = ?2
       and (select count(*) from club_admins where club_id = ?1) > 1 and (select count(*) from club_admins where user_id = ?2) > 1`,
  ).bind(ctx.club, user.id).run();
  if (!r.meta.changes) throw refused('last_admin');
  return { ok: true };
}
export async function deleteClub(ctx: Ctx) {
  const user = requireUser(ctx.user), name = v.text(ctx.body.name, 'name', 60);
  if (user.clubs.length <= 1) throw refused('only_club');
  const club = await ctx.db.prepare('select name from clubs where id = ?').bind(ctx.club).first<{ name: string }>();
  if (club?.name !== name) throw refused('name_mismatch');
  await ctx.db.batch([
    ctx.db.prepare('delete from sessions where club_id = ?').bind(ctx.club),   // takes the night's players, matches and edits with it
    ctx.db.prepare('delete from players where club_id = ?').bind(ctx.club),
    ctx.db.prepare('delete from clubs where id = ?').bind(ctx.club),
  ]);
  return { ok: true };
}

/* ---- members ---- */
export function playerOut(r: v.Row): v.Row {
  const { name_key: _, ...p } = r;
  return { ...p, aliases: JSON.parse(String(r.aliases)), active: r.active === 1 };
}
const nameKey = (name: string) => name.toLowerCase();

export async function players(ctx: Ctx) {
  return (await ctx.db.prepare('select * from players where club_id = ? order by id').bind(ctx.club).all()).results.map(playerOut);
}
export async function addPlayer(ctx: Ctx) {
  const name = v.text(ctx.body.name, 'name', 60), level = ctx.body.level == null ? 'I' : v.oneOf(ctx.body.level, 'level', v.LEVELS);
  const row = await ctx.db.prepare('insert into players (club_id, name, name_key, level) values (?, ?, ?, ?) returning *').bind(ctx.club, name, nameKey(name), level).first();
  return playerOut(row!);
}
export async function updatePlayer(ctx: Ctx) {
  const set: string[] = [], args: unknown[] = [];
  const put = (col: string, value: unknown) => { set.push(col + ' = ?'); args.push(value); };
  for (const [field, value] of Object.entries(ctx.body)) {
    if (field === 'name') { const n = v.text(value, 'name', 60); put('name', n); put('name_key', nameKey(n)); }
    else if (field === 'level') put('level', v.oneOf(value, 'level', v.LEVELS));
    else if (field === 'start_mmr') put('start_mmr', v.int(value, 'start_mmr', -9999, 99999));
    else if (field === 'active') put('active', v.bool(value, 'active') ? 1 : 0);
    else if (field === 'aliases') put('aliases', JSON.stringify(v.list(value, 'aliases', 50).map((a) => v.text(a, 'aliases', 60))));
    else throw invalid('field');
  }
  if (!set.length) throw invalid('field');
  const r = await ctx.db.prepare(`update players set ${set.join(', ')}, updated_at = ${NOW} where id = ? and club_id = ?`).bind(...args, ctx.id, ctx.club).run();
  if (!r.meta.changes) throw new ApiError(404, 'no_player');
  return { ok: true };
}

/* ---- pair rules ---- */
export async function rules(ctx: Ctx) {
  return (await ctx.db.prepare('select id, a, b, kind from pair_rules where club_id = ? order by id').bind(ctx.club).all()).results;
}
export async function addRule(ctx: Ctx) {
  const a = v.id(ctx.body.a, 'a'), b = v.id(ctx.body.b, 'b');
  if (a === b) throw invalid('b');
  return ctx.db.prepare('insert into pair_rules (club_id, a, b, kind) values (?, ?, ?, ?) returning id, a, b, kind')
    .bind(ctx.club, a, b, v.oneOf(ctx.body.kind, 'kind', ['with', 'apart'])).first();
}
export async function deleteRule(ctx: Ctx) {
  await ctx.db.prepare('delete from pair_rules where id = ? and club_id = ?').bind(ctx.id, ctx.club).run();
  return { ok: true };
}

/* ---- admins of this club (was the manage-admins edge function) ----
   Nobody sets a password for someone else. `add` and `reset` give a single-use link that the admin passes on. */
export async function admins(ctx: Ctx) {
  const me = requireUser(ctx.user), { db, body, club } = ctx;
  const list = async () => {
    const [people, invites] = await db.batch<v.Row>([
      db.prepare('select u.id, u.email, u.last_sign_in_at from club_admins a join users u on u.id = a.user_id where a.club_id = ? order by a.created_at, u.id').bind(club),
      db.prepare(`select i.email, i.expires_at from club_invites i where i.club_id = ?2 and ${LIVE_INVITE} order by i.email`).bind(Date.now(), club),
    ]);
    return { admins: people!.results.map((r) => ({ ...r, me: r.id === me.id })), invites: invites!.results };
  };
  const target = () => { if (typeof body.id !== 'string' || body.id.length > 64) throw invalid('id'); return body.id; };
  const address = () => { try { return v.email(body.email); } catch { throw new ApiError(400, 'bad_email'); } };

  if (body.action === 'list') return list();

  if (body.action === 'add') {
    const email = address(), token = randomToken();
    if (await db.prepare('select 1 from club_admins a join users u on u.id = a.user_id where a.club_id = ? and u.email = ?').bind(club, email).first()) throw new ApiError(400, 'already_admin');
    await db.prepare(`insert into club_invites (token_hash, club_id, email, invited_by, expires_at) values (?, ?, ?, ?, ?)
                      on conflict (club_id, email) do update set token_hash = excluded.token_hash, invited_by = excluded.invited_by, expires_at = excluded.expires_at`)
      .bind(await sha256(token), club, email, me.id, Date.now() + INVITE_MS).run();
    return { ...await list(), token };
  }
  if (body.action === 'uninvite') {
    await db.prepare('delete from club_invites where club_id = ? and email = ?').bind(club, address()).run();
    return list();
  }
  if (body.action === 'remove') {
    const id = target();
    if (id === me.id) throw new ApiError(400, 'cannot_remove_self');
    await db.prepare('delete from club_admins where club_id = ?1 and user_id = ?2 and (select count(*) from club_admins where club_id = ?1) > 1').bind(club, id).run();
    return list();
  }
  if (body.action === 'reset') {
    const id = target(), token = randomToken();
    if (id === me.id) throw new ApiError(400, 'use_change_password');
    const theirs = (await db.prepare('select club_id from club_admins where user_id = ?').bind(id).all<{ club_id: number }>()).results.map((r) => r.club_id);
    if (!theirs.includes(club)) throw new ApiError(400, 'not_admin_target');
    // An admin of a small club must not take over an account that also runs another club. Checked again when the link is used.
    if (!theirs.every((c) => me.clubs.includes(c))) throw forbidden('other_club_admin');
    await db.prepare('insert into password_links (token_hash, user_id, made_by, expires_at) values (?, ?, ?, ?)').bind(await sha256(token), id, me.id, Date.now() + RESET_MS).run();
    return { ...await list(), token };
  }
  throw new ApiError(400, 'unknown_action');
}

/* ---- errors from admins' devices ---- */
export async function addLog(ctx: Ctx) {
  const user = requireUser(ctx.user), b = ctx.body, club = b.club_id == null ? null : v.id(b.club_id, 'club_id');
  if (club !== null && !user.clubs.includes(club)) throw forbidden();
  await ctx.db.prepare('insert into client_logs (club_id, user_id, kind, message, detail, tab, app_version, device) values (?, ?, ?, ?, ?, ?, ?, ?)').bind(
    club, user.id, v.oneOf(b.kind, 'kind', ['error', 'rejection', 'sync', 'report']), v.text(b.message, 'message', 500),
    v.optional(b.detail, 'detail', 4000), v.optional(b.tab, 'tab', 20), v.optional(b.app_version, 'app_version', 20), v.optional(b.device, 'device', 300),
  ).run();
  return { ok: true };
}
