/* Who is asking, and which clubs they run. worker/index.ts calls these before any handler, for every route. */
import { ApiError, forbidden } from './http';

export interface User { id: string; email: string; clubs: number[]; tokenHash: string }

export const COOKIE = '__Host-bmm';
export const SESSION_MS = 30 * 86400_000;
export const cookieFor = (token: string, seconds: number) => `${COOKIE}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

export async function sha256(s: string): Promise<string> { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }
export function hex(b: ArrayBuffer): string { return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }

/* The signed-in user, or null. `cookie` is set when the session was past half its life and has been extended. */
export async function whoIs(request: Request, db: D1Database): Promise<{ user: User | null; cookie: string | null }> {
  const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`).exec(request.headers.get('cookie') ?? '')?.[1];
  if (!token) return { user: null, cookie: null };
  const tokenHash = await sha256(token), now = Date.now();
  const row = await db.prepare(
    `select u.id, u.email, s.expires_at, (select json_group_array(club_id) from club_admins where user_id = u.id) as clubs
       from auth_sessions s join users u on u.id = s.user_id where s.token_hash = ? and s.expires_at > ?`,
  ).bind(tokenHash, now).first<{ id: string; email: string; expires_at: number; clubs: string }>();
  if (!row) return { user: null, cookie: null };
  let cookie: string | null = null;
  if (row.expires_at - now < SESSION_MS / 2) {
    await db.prepare('update auth_sessions set expires_at = ? where token_hash = ?').bind(now + SESSION_MS, tokenHash).run();
    cookie = cookieFor(token, SESSION_MS / 1000);
  }
  return { user: { id: row.id, email: row.email, clubs: JSON.parse(row.clubs) as number[], tokenHash }, cookie };
}

export function requireUser(user: User | null): User {
  if (!user) throw new ApiError(401, 'not_signed_in', '28000');
  return user;
}
export function requireClub(user: User, clubId: number): number {
  if (!user.clubs.includes(clubId)) throw forbidden();
  return clubId;
}
