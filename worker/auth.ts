/* Sign-in. The browser stretches the password (PBKDF2, salted with the email) and sends the result; here it is
   hashed again with a random salt and a secret that is not in the database, because a free Worker has 10 ms of CPU. */
import { ApiError, forbidden, refused } from './http';
import { COOKIE, SESSION_MS, cookieFor, hex, requireUser, sha256 } from './access';
import type { Ctx } from './index';
import * as v from './validate';

const TRIES = 10, ACCOUNT_TRIES = 100, WINDOW_MS = 15 * 60_000;
export const INVITE_MS = 7 * 86400_000, RESET_MS = 86400_000;

/* Which links still work; ?1 is the time now. Asked again when a link is used, so a link kept by an admin who has
   since been removed is dead: an invitation needs its maker to run the club still, and a reset needs its maker to run
   every club of that account. */
export const LIVE_INVITE = 'i.expires_at > ?1 and exists (select 1 from club_admins a where a.club_id = i.club_id and a.user_id = i.invited_by)';
const LIVE_LINK = `l.expires_at > ?1 and (l.made_by is null or (
  exists (select 1 from club_admins t where t.user_id = l.user_id)
  and not exists (select 1 from club_admins t where t.user_id = l.user_id and t.club_id not in (select club_id from club_admins where user_id = l.made_by))))`;

export function randomToken(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function mac(env: Env, message: string): Promise<ArrayBuffer> {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new Error('AUTH_SECRET is missing or too short');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(message));
}
async function hashKey(env: Env, key: string): Promise<{ salt: string; hash: string }> {
  const salt = randomToken();
  return { salt, hash: hex(await mac(env, `pw:${salt}:${key}`)) };
}

async function limit(ctx: Ctx): Promise<void> {
  const { success } = await ctx.env.AUTH_LIMIT.limit({ key: ctx.ip });
  if (!success) throw new ApiError(429, 'too_many_tries');
}
function newSession(ctx: Ctx, userId: string, tokenHash: string): D1PreparedStatement {
  return ctx.db.prepare('insert into auth_sessions (token_hash, user_id, expires_at) values (?, ?, ?)').bind(tokenHash, userId, Date.now() + SESSION_MS);
}

export async function signIn(ctx: Ctx) {
  const email = v.email(ctx.body.email), key = v.key(ctx.body.key), { env, db } = ctx, now = Date.now();
  await limit(ctx);
  // Counted before checking, in one statement each, so many tries sent at once cannot slip past a limit: first this
  // email from this address, then this email from anywhere.
  const failKey = hex(await mac(env, `try:${email}|${ctx.ip}`)), accountKey = hex(await mac(env, `try:${email}`));
  const count = (key: string, most: number) => db.prepare(
    `insert into login_failures (key, count, since) values (?1, 1, ?2)
     on conflict (key) do update set count = iif(since < ?3, 1, count + 1), since = iif(since < ?3, ?2, since)
     where count < ?4 or since < ?3 returning count`,
  ).bind(key, now, now - WINDOW_MS, most).first();
  if (!await count(failKey, TRIES) || !await count(accountKey, ACCOUNT_TRIES)) throw new ApiError(429, 'too_many_tries');

  const row = await db.prepare('select id, email, pw_salt, pw_hash from users where email = ?').bind(email)
    .first<{ id: string; email: string; pw_salt: string | null; pw_hash: string | null }>();
  const given = new TextEncoder().encode(hex(await mac(env, `pw:${row?.pw_salt ?? 'none'}:${key}`)));
  const stored = new TextEncoder().encode(row?.pw_hash ?? '0'.repeat(64));
  const same = given.byteLength === stored.byteLength && crypto.subtle.timingSafeEqual(given, stored);
  if (!row?.pw_hash || !same) throw new ApiError(401, 'Invalid login credentials');

  const token = randomToken();
  await db.batch([
    db.prepare('delete from login_failures where key in (?, ?) or since < ?').bind(failKey, accountKey, now - 86400_000),
    db.prepare('delete from auth_sessions where user_id = ? and expires_at < ?').bind(row.id, now),
    newSession(ctx, row.id, await sha256(token)),
    db.prepare('update users set last_sign_in_at = ? where id = ?').bind(new Date(now).toISOString(), row.id),
  ]);
  ctx.cookie = cookieFor(token, SESSION_MS / 1000);
  return { user: { id: row.id, email: row.email } };
}

export async function me(ctx: Ctx) { return { user: ctx.user && { id: ctx.user.id, email: ctx.user.email } }; }

export async function signOut(ctx: Ctx) {
  if (ctx.user) await ctx.db.prepare('delete from auth_sessions where token_hash = ?').bind(ctx.user.tokenHash).run();
  ctx.cookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  return { ok: true };
}

export async function changePassword(ctx: Ctx) {
  const user = requireUser(ctx.user), { salt, hash } = await hashKey(ctx.env, v.key(ctx.body.key));
  await ctx.db.batch([
    ctx.db.prepare('update users set pw_salt = ?, pw_hash = ? where id = ?').bind(salt, hash, user.id),
    ctx.db.prepare('delete from auth_sessions where user_id = ? and token_hash <> ?').bind(user.id, user.tokenHash),
    ctx.db.prepare('delete from password_links where user_id = ?').bind(user.id),
  ]);
  return { user: { id: user.id, email: user.email } };
}

/* Single-use link. The page needs the email first, because the password is salted with it. */
const linkHash = (ctx: Ctx) => {
  const t = ctx.body.token;
  if (typeof t !== 'string' || !/^[\w-]{43}$/.test(t)) throw refused('bad_link');
  return sha256(t);
};
export async function linkInfo(ctx: Ctx) {
  await limit(ctx);
  const row = await ctx.db.prepare(`select u.email from password_links l join users u on u.id = l.user_id where l.token_hash = ?2 and ${LIVE_LINK}`)
    .bind(Date.now(), await linkHash(ctx)).first<{ email: string }>();
  if (!row) throw refused('bad_link');
  return row;
}
export async function useLink(ctx: Ctx) {
  await limit(ctx);
  const { db } = ctx, { salt, hash } = await hashKey(ctx.env, v.key(ctx.body.key)), link = await linkHash(ctx), token = randomToken(), now = Date.now();
  // One transaction: the link is gone only if the password is set, and a second use finds no owner.
  const owner = `(select l.user_id from password_links l where l.token_hash = ?2 and ${LIVE_LINK})`;
  const [user] = await db.batch<{ id: string; email: string }>([
    db.prepare(`update users set pw_salt = ?3, pw_hash = ?4, last_sign_in_at = ?5 where id = ${owner} returning id, email`).bind(now, link, salt, hash, new Date(now).toISOString()),
    db.prepare(`delete from auth_sessions where user_id = ${owner}`).bind(now, link),
    db.prepare(`insert into auth_sessions (token_hash, user_id, expires_at) select ?3, l.user_id, ?4 from password_links l where l.token_hash = ?2 and ${LIVE_LINK}`)
      .bind(now, link, await sha256(token), now + SESSION_MS),
    db.prepare(`delete from password_links where user_id = ${owner}`).bind(now, link),
  ]);
  if (!user?.results[0]) throw refused('bad_link');
  ctx.cookie = cookieFor(token, SESSION_MS / 1000);
  return { user: user.results[0] };
}

/* Invitation to run a club. A new person sets a password here. Someone with an account must be signed in to it: the
   link never touches an existing password, and holding the account without the link gives nothing. */
export async function inviteInfo(ctx: Ctx) {
  await limit(ctx);
  const row = await ctx.db.prepare(`select c.name as club, i.email, exists (select 1 from users u where u.email = i.email) as account
                                    from club_invites i join clubs c on c.id = i.club_id where i.token_hash = ?2 and ${LIVE_INVITE}`)
    .bind(Date.now(), await linkHash(ctx)).first<{ club: string; email: string; account: number }>();
  if (!row) throw refused('bad_link');
  return { ...row, account: row.account === 1 };
}
export async function useInvite(ctx: Ctx) {
  const { email, account } = await inviteInfo(ctx), { db, user } = ctx, link = await linkHash(ctx), now = Date.now();
  const invite = `club_invites i where i.token_hash = ?2 and ${LIVE_INVITE}`;
  if (account) {
    if (user?.email !== email) throw forbidden('sign_in_first');
    const [, used] = await db.batch<{ club_id: number }>([
      db.prepare(`insert into club_admins (club_id, user_id) select i.club_id, ?3 from ${invite} on conflict do nothing`).bind(now, link, user.id),
      db.prepare(`delete from club_invites as i where i.token_hash = ?2 and ${LIVE_INVITE} returning club_id`).bind(now, link),
    ]);
    if (!used?.results[0]) throw refused('bad_link');
    return { user: { id: user.id, email }, club: used.results[0].club_id };
  }
  const { salt, hash } = await hashKey(ctx.env, v.key(ctx.body.key)), token = randomToken(), id = crypto.randomUUID();
  // Everything after the first statement needs the account it made, so of two people opening the link one gets nothing.
  const made = 'exists (select 1 from users where id = ?3)';
  const [, , , used] = await db.batch<{ club_id: number }>([
    db.prepare(`insert into users (id, email, pw_salt, pw_hash, last_sign_in_at) select ?3, i.email, ?4, ?5, ?6 from ${invite} on conflict (email) do nothing`)
      .bind(now, link, id, salt, hash, new Date(now).toISOString()),
    db.prepare(`insert into club_admins (club_id, user_id) select i.club_id, ?3 from ${invite} and ${made}`).bind(now, link, id),
    db.prepare('insert into auth_sessions (token_hash, user_id, expires_at) select ?, id, ? from users where id = ?').bind(await sha256(token), now + SESSION_MS, id),
    db.prepare(`delete from club_invites where token_hash = ?2 and expires_at > ?1 and ${made} returning club_id`).bind(now, link, id),
  ]);
  if (!used?.results[0]) throw refused('bad_link');
  ctx.cookie = cookieFor(token, SESSION_MS / 1000);
  return { user: { id, email }, club: used.results[0].club_id };
}
