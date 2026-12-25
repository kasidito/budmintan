/* Errors the app understands: `code` keeps the values js/db.js already passes on (23505, P0002, P0001, 42501, 22023). */
export class ApiError extends Error {
  constructor(readonly status: number, readonly error: string, readonly code: string | null = null, readonly more: Record<string, unknown> = {}) { super(error); }
}
export const invalid = (what: string) => new ApiError(422, 'invalid_' + what, '22023');
export const forbidden = (error = 'not_admin') => new ApiError(403, error, '42501');
export const refused = (error: string) => new ApiError(400, error, 'P0001');
export const notOpen = () => new ApiError(409, 'session_not_open', 'P0002');

/* A constraint refused by the database, as the error the app expects. Null when it is something else. */
export function fromDatabase(e: unknown): ApiError | null {
  const m = e instanceof Error ? e.message : '';
  if (m.includes('UNIQUE constraint failed')) return new ApiError(409, 'duplicate', '23505');
  if (m.includes('FOREIGN KEY constraint failed')) return forbidden('other_club');
  if (m.includes('CHECK constraint failed')) return invalid('value');
  return null;
}

const MAX_BODY = 1_000_000;
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new ApiError(415, 'json_only');
  const tooBig = new ApiError(413, 'too_large');
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw tooBig;
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {       // counted while reading: the header can be missing or wrong
    size += part.byteLength;
    if (size > MAX_BODY) throw tooBig;
    parts.push(part);
  }
  let body: unknown;
  try { body = JSON.parse(await new Blob(parts).text()); } catch { throw new ApiError(400, 'bad_json'); }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'bad_json');
  return body as Record<string, unknown>;
}
