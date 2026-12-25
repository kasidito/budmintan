/* Input checks. Each returns the clean value or throws a 422 that names the field. */
import { invalid } from './http';

export type Row = Record<string, unknown>;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;

export function text(v: unknown, what: string, max: number, min = 1): string {
  if (typeof v !== 'string') throw invalid(what);
  const s = v.trim();
  if (s.length < min || s.length > max) throw invalid(what);
  return s;
}
export function optional(v: unknown, what: string, max: number): string | null {
  if (v == null) return null;
  if (typeof v !== 'string' || v.length > max) throw invalid(what);
  return v;
}
export function int(v: unknown, what: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw invalid(what);
  return v;
}
export function id(v: unknown, what = 'id'): number { return int(v, what, 1, Number.MAX_SAFE_INTEGER); }
export function rating(v: unknown, what: string): number | null {
  if (v == null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 99999) throw invalid(what);
  return v;
}
export function bool(v: unknown, what: string): boolean { if (typeof v !== 'boolean') throw invalid(what); return v; }
export function oneOf<T extends string>(v: unknown, what: string, all: readonly T[]): T {
  if (!all.includes(v as T)) throw invalid(what);
  return v as T;
}
export function list(v: unknown, what: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw invalid(what);
  return v;
}
export function object(v: unknown, what: string): Row {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw invalid(what);
  return v as Row;
}
export function time(v: unknown, what: string): string | null {
  if (v == null) return null;
  if (typeof v !== 'string' || !TIME.test(v) || Number.isNaN(Date.parse(v))) throw invalid(what);
  return v;
}
export function date(v: unknown, what: string): string {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v))) throw invalid(what);
  return v;
}
export function email(v: unknown): string {
  const s = text(v, 'email', 254).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw invalid('email');
  return s;
}
/* The browser never sends the password, only 32 bytes derived from it, as hex. */
export function key(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw invalid('key');
  return v;
}
export function saveId(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w-]{16,64}$/.test(v)) throw invalid('save_id');
  return v;
}
export const LEVELS = ['B', 'N', 'I', 'A', 'P'] as const;
export const MODES = ['normal', 'competitive', 'social'] as const;
export function unique(ids: number[], what: string): void { if (new Set(ids).size !== ids.length) throw invalid(what); }
export function pair(v: unknown, what: string): [number, number] {
  const [a, b] = list(v, what, 2, 2);
  return [id(a, what), id(b, what)];
}
export function queryInt(url: URL, name: string, fallback: number, lo: number, hi: number): number {
  const s = url.searchParams.get(name);
  return s === null ? fallback : int(/^\d{1,15}$/.test(s) ? Number(s) : NaN, name, lo, hi);
}
