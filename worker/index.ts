/* The Budmintan API. One table of routes; who may use a route is decided by the list it is in, before its handler runs:
   PUBLIC anyone, USER any signed-in admin, CLUB only an admin of the club in the address. */
import { ApiError, fromDatabase, readBody } from './http';
import { requireClub, requireUser, whoIs, type User } from './access';
import * as auth from './auth';
import * as clubs from './clubs';
import * as night from './sync';
import * as read from './read';
import type { Row } from './validate';

export interface Ctx {
  env: Env; db: D1Database; url: URL; ip: string; user: User | null; body: Row;
  club: number; id: number;             // from the address; 0 when the route has none
  cookie: string | null; written: number;
}
type Route = [method: string, path: string, handler: (ctx: Ctx) => Promise<unknown>];

const PUBLIC: Route[] = [
  ['GET', '/health', read.health],
  ['POST', '/live', read.live],
  ['GET', '/auth/me', auth.me],
  ['POST', '/auth/sign-in', auth.signIn],
  ['POST', '/auth/sign-out', auth.signOut],
  ['POST', '/auth/link-info', auth.linkInfo],
  ['POST', '/auth/link', auth.useLink],
];
const USER: Route[] = [
  ['POST', '/auth/password', auth.changePassword],
  ['GET', '/clubs', clubs.myClubs],
  ['POST', '/clubs', clubs.createClub],
  ['POST', '/logs', clubs.addLog],
];
const CLUB: Route[] = [
  ['PATCH', '/clubs/:club', clubs.renameClub],
  ['POST', '/clubs/:club/leave', clubs.leaveClub],
  ['POST', '/clubs/:club/delete', clubs.deleteClub],
  ['GET', '/clubs/:club/players', clubs.players],
  ['POST', '/clubs/:club/players', clubs.addPlayer],
  ['PATCH', '/clubs/:club/players/:id', clubs.updatePlayer],
  ['GET', '/clubs/:club/rules', clubs.rules],
  ['POST', '/clubs/:club/rules', clubs.addRule],
  ['DELETE', '/clubs/:club/rules/:id', clubs.deleteRule],
  ['POST', '/clubs/:club/admins', clubs.admins],
  ['GET', '/clubs/:club/sessions/open', read.openSession],
  ['GET', '/clubs/:club/sessions/watch', read.watch],
  ['POST', '/clubs/:club/sessions', night.createSession],
  ['POST', '/clubs/:club/sessions/import', night.importDay],
  ['PATCH', '/clubs/:club/sessions/:id', night.retitleSession],
  ['POST', '/clubs/:club/sessions/:id/sync', night.sync],
  ['POST', '/clubs/:club/sessions/:id/close', night.close],
  ['PUT', '/clubs/:club/sessions/:id/live', night.setLive],
  ['GET', '/clubs/:club/days', read.days],
  ['GET', '/clubs/:club/nights', read.nights],
  ['GET', '/clubs/:club/export', read.exportClub],
];
const ROUTES = ([['public', PUBLIC], ['user', USER], ['club', CLUB]] as const).flatMap(([access, list]) => list.map(([method, path, handler]) => ({
  access, method, path, handler, pattern: new RegExp('^/api' + path.replace(/:(\w+)/g, '(?<$1>[1-9]\\d{0,14})') + '$'),
})));

async function answer(request: Request, env: Env, log: { route: string; written: number }): Promise<{ data: unknown; cookie: string | null }> {
  const url = new URL(request.url), here = ROUTES.filter((r) => r.pattern.test(url.pathname));
  if (!here.length) throw new ApiError(404, 'not_found');
  log.route = here[0]!.path;
  const route = here.find((r) => r.method === request.method);
  if (!route) throw new ApiError(405, 'method_not_allowed');
  const writes = route.method !== 'GET';
  // The cookie is also sent by other sites' forms in some browsers; a write must come from this site's own pages.
  if (writes && request.headers.get('origin') !== url.origin) throw new ApiError(403, 'bad_origin');

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (route.path === '/live' && !(await env.LIVE_LIMIT.limit({ key: ip })).success) throw new ApiError(429, 'too_many_requests');
  const args = route.pattern.exec(url.pathname)?.groups ?? {}, { user, cookie } = await whoIs(request, env.DB);
  const ctx: Ctx = { env, db: env.DB, url, ip, user, body: {}, club: Number(args.club ?? 0), id: Number(args.id ?? 0), cookie, written: 0 };
  if (route.access !== 'public') requireUser(user);
  if (route.access === 'club') requireClub(requireUser(user), ctx.club);
  if (writes) ctx.body = await readBody(request);
  try {
    const data = await route.handler(ctx);
    return { data, cookie: ctx.cookie };
  } finally { log.written = ctx.written; }
}

export default {
  async fetch(request, env): Promise<Response> {
    const t0 = Date.now(), log = { route: 'none', written: 0 };
    const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    let status = 200, data: unknown, failure: string | undefined;
    try {
      const r = await answer(request, env, log);
      data = r.data ?? null;
      if (r.cookie) headers.set('set-cookie', r.cookie);
    } catch (e) {
      const known = e instanceof ApiError ? e : fromDatabase(e);
      status = known?.status ?? 500;
      data = { error: known?.error ?? 'server_error', code: known?.code ?? null, ...known?.more };
      failure = known?.error ?? (e instanceof Error ? e.message.slice(0, 300) : 'unknown');
    }
    // The route's pattern, never the address, the person, or anything they typed.
    const line = JSON.stringify({ method: request.method, route: log.route, status, ms: Date.now() - t0, written: log.written, error: failure });
    if (status >= 500) console.error(line); else console.log(line);
    return Response.json(data, { status, headers });
  },
} satisfies ExportedHandler<Env>;
