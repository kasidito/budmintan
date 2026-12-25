/* Sign-in. The browser stretches the password (PBKDF2, salted with the email) and sends the result; here it is
   hashed again with a random salt and a secret that is not in the database, because a free Worker has 10 ms of CPU. */
import { ApiError, refused } from './http';
import { COOKIE, SESSION_MS, cookieFor, hex, requireUser, sha256 } from './access';
import type { Ctx } from './index';
import * as v from './validate';

const TRIES = 10, ACCOUNT_TRIES = 100, WINDOW_MS = 15 * 60_000;

function randomToken(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function mac(env: Env, message: string): Promise<ArrayBuffer> {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new Error('AUTH_SECRET is missing or too short');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, enc.encode(message));
}
export async function hashKey(env: Env, key: string): Promise<{ salt: string; hash: string }> {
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
  const row = await ctx.db.prepare('select u.email from password_links l join users u on u.id = l.user_id where l.token_hash = ? and l.expires_at > ?')
    .bind(await linkHash(ctx), Date.now()).first<{ email: string }>();
  if (!row) throw refused('bad_link');
  return row;
}
export async function useLink(ctx: Ctx) {
  await limit(ctx);
  const { db } = ctx, { salt, hash } = await hashKey(ctx.env, v.key(ctx.body.key)), link = await linkHash(ctx), token = randomToken(), now = Date.now();
  // One transaction: the link is gone only if the password is set, and a second use finds no owner.
  const owner = '(select user_id from password_links where token_hash = ?1 and expires_at > ?2)';
  const [user] = await db.batch<{ id: string; email: string }>([
    db.prepare(`update users set pw_salt = ?3, pw_hash = ?4, last_sign_in_at = ?5 where id = ${owner} returning id, email`).bind(link, now, salt, hash, new Date(now).toISOString()),
    db.prepare(`delete from auth_sessions where user_id = ${owner}`).bind(link, now),
    db.prepare('insert into auth_sessions (token_hash, user_id, expires_at) select ?3, user_id, ?4 from password_links where token_hash = ?1 and expires_at > ?2')
      .bind(link, now, await sha256(token), now + SESSION_MS),
    db.prepare(`delete from password_links where user_id = ${owner}`).bind(link, now),
  ]);
  if (!user?.results[0]) throw refused('bad_link');
  ctx.cookie = cookieFor(token, SESSION_MS / 1000);
  return { user: user.results[0] };
}
