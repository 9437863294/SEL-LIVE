import 'server-only';

/**
 * Who used SEL Live, from the sessions the app already keeps (`userSessions`). Its record says only
 * when somebody was last active, so the past cannot be worked out from it: each hour is counted just
 * after it ended, and kept as numbers without names.
 */

import { shortHash } from '../app/redact';
import { addTo, mark, newSessions, type SessionTally } from '../app/tally';
import { HOUR_MS, MINUTE_MS } from '../time';
import { db, resourceId } from './store';

const SESSIONS = 'userSessions';
/** Sessions belong to the app, not to one of its services: this stands where a service's id does. */
export const sessionsOwner = (project: string): string => resourceId(project, 'run', 'app', 'sessions');
const MOST = 5000;

export const millis = (value: unknown): number | null => {
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') return value.toMillis() as number;
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'seconds' in value) return Number(value.seconds) * 1000;
  return typeof value === 'number' ? value : null;
};

export interface SessionRow {
  id: string;
  userId: string;
  userName: string;
  device: string;
  browser: string;
  app: boolean;
  ip: string | null;
  startedAt: number | null;
  lastActiveAt: number | null;
}
const rowOf = (id: string, data: FirebaseFirestore.DocumentData): SessionRow => ({
  id,
  userId: String(data.userId ?? ''),
  userName: String(data.userName ?? ''),
  device: String(data.deviceType || 'Unknown'),
  browser: String(data.browser || 'Unknown'),
  app: data.client === 'app',
  ip: typeof data.ipAddress === 'string' ? data.ipAddress : null,
  startedAt: millis(data.startedAt),
  lastActiveAt: millis(data.lastActiveAt),
});

/** Sessions with a sign of life since `since`. */
export async function sessionsSince(since: number): Promise<SessionRow[]> {
  const { docs } = await db().collection(SESSIONS).where('lastActiveAt', '>=', new Date(since)).limit(MOST).get();
  return docs.map((document) => rowOf(document.id, document.data()));
}

async function byId(collection: string, ids: Iterable<string>): Promise<Map<string, FirebaseFirestore.DocumentData>> {
  const wanted = [...new Set(ids)].filter((id) => id && !id.includes('/'));
  const out = new Map<string, FirebaseFirestore.DocumentData>();
  for (let i = 0; i < wanted.length; i += 300) {
    for (const document of await db().getAll(...wanted.slice(i, i + 300).map((id) => db().collection(collection).doc(id)))) if (document.exists) out.set(document.id, document.data()!);
  }
  return out;
}

export const NO_DEPARTMENT = 'No department';
/** Each person's department: the user record's own, else the one greytHR's roster holds for them. */
export async function departmentsOf(users: readonly string[]): Promise<Map<string, string>> {
  const people = await byId('users', users);
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const roster = await byId('greythrCurrentRoster', [...people.values()].filter((person) => !text(person.department)).map((person) => String(person.employeeId ?? '')));
  return new Map([...people].map(([id, person]) => [id, text(person.department) || text(roster.get(String(person.employeeId ?? ''))?.department) || NO_DEPARTMENT]));
}

export async function sessionHour(hour: number): Promise<SessionTally> {
  const [active, { docs: ended }] = await Promise.all([sessionsSince(hour), db().collection(SESSIONS).where('terminatedAt', '>=', new Date(hour)).limit(MOST).get()]);
  // Somebody who came only after the hour is not in it.
  const rows = active.filter((row) => (row.startedAt ?? 0) < hour + HOUR_MS);
  const departments = await departmentsOf(rows.map((row) => row.userId));
  const tally = newSessions();
  for (const row of rows) {
    const who = shortHash(row.userId);
    tally.active += 1;
    tally[row.app ? 'app' : 'web'] += 1;
    if (row.startedAt !== null && row.startedAt >= hour) tally.started += 1;
    tally.devices[row.device] = (tally.devices[row.device] ?? 0) + 1;
    mark(tally.people, who);
    mark((tally.departments[departments.get(row.userId) ?? NO_DEPARTMENT] ??= []), who);
  }
  for (const document of ended) {
    const data = document.data();
    const [from, to, end] = [millis(data.startedAt), millis(data.lastActiveAt), millis(data.terminatedAt)];
    if (end === null || end >= hour + HOUR_MS) continue;
    tally.ended += 1;
    if (from !== null && to !== null && to >= from) addTo(tally.minutes, (to - from) / MINUTE_MS);
  }
  return tally;
}
