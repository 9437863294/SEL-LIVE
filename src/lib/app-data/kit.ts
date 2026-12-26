/** Small helpers for the sources: reading a stored value whatever shape it was saved in. */

import type { DataValue, Reader } from './types.ts';

export const text = (value: unknown): string | null => {
  if (typeof value === 'number') return String(value);
  const found = typeof value === 'string' ? value.trim() : '';
  return found || null;
};

export const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const found = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  return Number.isFinite(found) ? Math.round(found * 100) / 100 : null;
};

export const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : [];

export const flag = (value: unknown): boolean => value === true;

const INDIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

/** A stored date as the calendar reads in India: a `Date`, `YYYY-MM-DD…` text, or `DD-MM-YYYY` / `DD/MM/YYYY` text. */
export function day(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : INDIA.format(value);
  if (typeof value !== 'string') return null;
  const found = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(found)) return found;
  const indian = found.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (indian) return `${indian[3]}-${indian[2]!.padStart(2, '0')}-${indian[1]!.padStart(2, '0')}`;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(found)) return null;
  const parsed = new Date(found);
  return Number.isNaN(parsed.getTime()) ? null : INDIA.format(parsed);
}

/**
 * The same calendar day as a local-time `Date`, for the modules' own date functions. They read a
 * date in the machine's time zone, and the server's is not India's.
 */
export function local(value: unknown): Date | null {
  const found = day(value);
  if (!found) return null;
  const [year, month, date] = found.split('-').map(Number);
  return new Date(year!, month! - 1, date!);
}

/** A local-time `Date` back to its calendar day. */
export const dayOfLocal = (date: Date | null | undefined): string | null =>
  date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : null;

/** Whole days from today to a date: negative once it has passed. */
export function daysLeft(date: string | null, today: string): number | null {
  if (!date) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** The day this many days before another. */
export const daysBefore = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/** A value inside a document by its dotted path: `at(data, 'expense.requestNo')`. */
export function at(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), data);
}

/** Document id → its name, for turning stored ids into words. */
export async function namesOf(read: Reader, collection: string, field = 'name'): Promise<(id: unknown) => string | null> {
  const names = new Map((await read.all(collection, [field])).map((doc) => [doc.id, text(doc.data[field])]));
  return (id) => (typeof id === 'string' ? names.get(id) ?? null : null);
}

/** The names behind a list of ids, unknown ones left out. */
export const namesIn = (ids: unknown, nameOf: (id: unknown) => string | null): string[] => list(ids).flatMap((id) => nameOf(id) ?? []);

/** Leaves out what is empty, so a row carries only what is known. */
export function filled(values: Record<string, DataValue | undefined>): Record<string, DataValue> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)),
  ) as Record<string, DataValue>;
}

/** The id of the parent document in "parents/p1/children/c1" (`up` 1), or its grandparent (`up` 2). */
export const parentId = (path: string, up = 1): string => path.split('/').at(-1 - 2 * up) ?? '';
