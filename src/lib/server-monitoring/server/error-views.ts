import 'server-only';

/** Errors: the groups seen in a period, one of them, and what people note about them. */

import { randomUUID } from 'node:crypto';

import { authenticateUserById } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';

import { ERROR_STATUSES, severityOf, totalOf, type ErrorGroup, type ErrorStatus } from '../app/errors';
import { redactText } from '../app/redact';
import type { ErrorDetail, ErrorSummary, ErrorsView } from '../app/views';
import { MONITORING_COLLECTIONS as C } from '../collections';
import { monitoringRightsFrom } from '../permissions';
import { DAY_MS, HOUR_MS, floorDay, floorHour, hourKeyOf, hourStartMs, type TimeRange } from '../time';
import { moduleOf } from '../app/modules';
import type { ErrorTally } from '../app/tally';
import type { AppService, ErrorSample } from './app-collector';
import { appFrame, loadApp, noteCompleteness, readUnstored, type AppFrame } from './app-loader';
import { errorId, errorRef, readGroup } from './error-store';
import { db } from './store';

const MOST = 600;
export const NOTE_MAX = 1000;

const inside = (group: ErrorGroup, { from, to }: Pick<TimeRange, 'from' | 'to'>): [number, number] => {
  const [first, last] = [hourKeyOf(from), hourKeyOf(to - 1)];
  return Object.entries(group.counts).reduce<[number, number]>((sum, [key, [n, requests]]) => (key >= first && key <= last ? [sum[0] + n, sum[1] + requests] : sum), [0, 0]);
};
const summaryOf = (group: ErrorGroup, [n, requests]: [number, number]): ErrorSummary => ({ id: group.id, type: group.type, text: group.text, route: group.route, module: group.module, source: group.source, severity: severityOf(group.source), status: group.status, assignee: group.assignee?.name ?? null, firstSeen: group.firstSeen, lastSeen: group.lastSeen, n, requests, version: group.lastRevision, reopened: group.reopened });

/** An error of the last minutes, as the next collection will store it. */
const freshGroup = (service: AppService, project: string, sample: ErrorSample, first: number): ErrorGroup => ({ id: errorId(service.id, sample.fingerprint), project, service: service.id, fingerprint: sample.fingerprint, type: sample.type, text: sample.text, stack: sample.stack, route: sample.route, method: sample.method, module: sample.route ? moduleOf(sample.route) : '', source: sample.source, firstSeen: first, lastSeen: sample.at, firstRevision: sample.revision, lastRevision: sample.revision, trace: sample.trace, status: 'open', assignee: null, notes: [], resolvedAt: null, resolvedRevision: null, reopened: 0, reopenedAt: null, counts: {}, older: [0, 0] });

interface Fresh {
  group: ErrorGroup;
  /** By the start of the stretch it was read in. */
  tallies: Array<{ t: number; tally: ErrorTally }>;
}
/** What the log holds of one service that is not stored yet. */
async function freshErrors(f: AppFrame, service: string | null): Promise<Map<string, Fresh>> {
  const reading = await readUnstored(f);
  const found = service ? reading?.services.get(service) : undefined;
  if (!found) return new Map();
  return new Map(
    [...found.samples.values()].map((sample) => {
      const tallies = [...found.stretches].flatMap(([t, parts]) => (parts.errors[sample.fingerprint] ? [{ t, tally: parts.errors[sample.fingerprint] }] : []));
      const group = freshGroup(found, f.project!, sample, Math.min(sample.at, ...tallies.map(({ tally }) => tally.first)));
      return [group.id, { group, tallies }];
    }),
  );
}
/** The stored group with the newest occurrence on it: its status and notes, the log's last time. */
const joined = (stored: ErrorGroup | undefined, fresh: Fresh | undefined): ErrorGroup => (stored && fresh ? { ...stored, lastSeen: Math.max(stored.lastSeen, fresh.group.lastSeen), lastRevision: fresh.group.lastRevision ?? stored.lastRevision, trace: fresh.group.trace ?? stored.trace } : (stored ?? fresh!.group));

async function seenIn(f: AppFrame): Promise<{ rows: ErrorSummary[]; more: boolean }> {
  if (!f.service) return { rows: [], more: false };
  const fresh = await freshErrors(f, f.service.id);
  // A period of minutes is only in the log; stored hours would count too much.
  const short = f.range.grain === 'slot';
  const documents = short
    ? fresh.size ? await db().getAll(...[...fresh.keys()].map(errorRef)) : []
    : (await db().collection(C.errors).where('lastSeen', '>=', f.range.from).orderBy('lastSeen', 'desc').limit(MOST).get()).docs;
  const stored = new Map(documents.flatMap((document) => (document.exists ? [readGroup(document.data()!)] : [])).filter((group) => group.service === f.service!.id).map((group) => [group.id, group]));
  const rows = [...new Set([...stored.keys(), ...fresh.keys()])].map((id) => {
    const counted: [number, number] = short || !stored.has(id) ? [0, 0] : inside(stored.get(id)!, f.range);
    for (const { tally } of fresh.get(id)?.tallies ?? []) {
      counted[0] += tally.n;
      counted[1] += tally.requests;
    }
    return summaryOf(joined(stored.get(id), fresh.get(id)), counted);
  });
  return { rows: rows.filter((row) => row.n > 0).sort((x, y) => y.n - x.n), more: !short && documents.length >= MOST };
}
/** Errors that happened in the period, most first. */
export const errorsSeen = async (f: AppFrame): Promise<ErrorSummary[]> => (await seenIn(f)).rows;

export async function errors(query: URLSearchParams, now: number, canManage: boolean): Promise<ErrorsView> {
  const f = await appFrame(query, now);
  const [{ rows, more }, stretch] = await Promise.all([seenIn(f), loadApp(f, ['errors'], f.range.from, f.range.to)]);
  const counts: Record<ErrorStatus, number> = { open: 0, resolved: 0, ignored: 0 };
  for (const row of rows) counts[row.status] += 1;
  return {
    meta: noteCompleteness(f, stretch),
    rows,
    points: stretch.rows.map(({ t, parts }) => ({ t, measured: parts !== null, n: Object.values(parts?.errors ?? {}).reduce((sum, tally) => sum + tally.n, 0) })),
    counts,
    modules: [...new Set(rows.map((row) => row.module).filter(Boolean))].sort((x, y) => x.localeCompare(y)),
    more,
    canManage,
  };
}

const known = (id: string) => /^[\w.~-]{10,300}$/.test(id);
const serviceOf = (id: string) => id.slice(0, id.lastIndexOf('~'));

export async function errorDetail(query: URLSearchParams, now: number, canManage: boolean): Promise<ErrorDetail | null> {
  const id = query.get('error') ?? '';
  if (!known(id)) return null;
  const [frame, document] = await Promise.all([appFrame(query, now), errorRef(id).get()]);
  const stored = document.exists ? readGroup(document.data()!) : undefined;
  // Counts are kept by the hour, so a shorter period is widened to its hours.
  const range: TimeRange = frame.range.grain === 'slot' ? { ...frame.range, from: floorHour(frame.range.from), grain: 'hour' } : frame.range;
  const f: AppFrame = { ...frame, range, meta: { ...frame.meta, range } };
  let fresh = (await freshErrors(f, serviceOf(id))).get(id);
  // Followed here from a request that has only just failed, whatever period is chosen.
  if (!stored && !fresh) fresh = (await freshErrors({ ...f, range: { ...range, from: floorHour(now) - 2 * HOUR_MS, to: now } }, serviceOf(id))).get(id);
  if (!stored && !fresh) return null;
  const group = joined(stored, fresh);
  const hours = [...Object.entries(group.counts).map(([key, [n]]) => ({ t: hourStartMs(key), n })), ...(fresh?.tallies ?? []).map(({ t, tally }) => ({ t, n: tally.n }))];
  const size = range.grain === 'day' ? DAY_MS : HOUR_MS;
  const points: ErrorDetail['points'] = [];
  for (let t = size === DAY_MS ? floorDay(range.from) : floorHour(range.from); t < range.to; t += size)
    points.push({ t, measured: f.checkpoint.dataFrom !== null && t + size > f.checkpoint.dataFrom, n: hours.filter((hour) => hour.t >= t && hour.t < t + size).reduce((sum, hour) => sum + hour.n, 0) });
  const extra = (fresh?.tallies ?? []).reduce<[number, number]>((sum, { t, tally }) => (t >= floorHour(range.from) && t < range.to ? [sum[0] + tally.n, sum[1] + tally.requests] : sum), [0, 0]);
  const [n, requests] = totalOf(group);
  const within = inside(group, range);
  const { counts: _counts, older: _older, notes, ...rest } = group;
  const revisions = f.resources.find((resource) => resource.id === group.service)?.config?.revisions ?? [];
  return {
    meta: f.meta,
    group: rest,
    summary: summaryOf(group, [within[0] + extra[0], within[1] + extra[1]]),
    notes,
    total: { n: n + (fresh?.tallies ?? []).reduce((sum, { tally }) => sum + tally.n, 0), requests },
    points,
    deployments: revisions.filter((revision) => revision.createdAt !== null && revision.createdAt <= group.firstSeen && revision.createdAt > group.firstSeen - DAY_MS),
    canManage: canManage && stored !== undefined,
  };
}

/** People to choose from when assigning: active, by name or employee number. Names only — no address, no phone. */
export async function assignable(text: string): Promise<Array<{ id: string; code: string; name: string; designation: string }>> {
  const words = text.trim().toLowerCase().slice(0, 60);
  if (words.length < 2) return [];
  const { docs } = await db().collection('users').select('name', 'employeeNo', 'designation', 'status').get();
  return docs
    .map((document) => ({ id: document.id, ...document.data() }) as { id: string; name?: string; employeeNo?: string; designation?: string; status?: string })
    .filter((user) => user.name && user.status !== 'Inactive' && `${user.employeeNo ?? ''} ${user.name}`.toLowerCase().includes(words))
    .slice(0, 20)
    .map((user) => ({ id: user.id, code: user.employeeNo ?? '', name: user.name!, designation: user.designation ?? '' }));
}

export interface ErrorChange {
  id: string;
  status?: ErrorStatus;
  /** A user's id; null takes the assignment away. */
  assignee?: string | null;
  note?: string;
}
/** The change, or what is wrong with it. */
export function readChange(input: unknown): ErrorChange | string {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !known(raw.id)) return 'Choose an error.';
  const out: ErrorChange = { id: raw.id };
  if (raw.status !== undefined) {
    if (typeof raw.status !== 'string' || !Object.hasOwn(ERROR_STATUSES, raw.status)) return 'Choose Open, Resolved or Ignored.';
    out.status = raw.status as ErrorStatus;
  }
  if (raw.assignee !== undefined) {
    if (raw.assignee !== null && (typeof raw.assignee !== 'string' || !/^[^/]{1,200}$/.test(raw.assignee))) return 'Choose a person.';
    out.assignee = raw.assignee;
  }
  if (raw.note !== undefined) {
    const note = typeof raw.note === 'string' ? raw.note.trim() : '';
    if (!note) return 'Write a note.';
    if (note.length > NOTE_MAX) return `Keep the note to ${NOTE_MAX.toLocaleString('en-IN')} characters.`;
    out.note = note;
  }
  return out.status === undefined && out.assignee === undefined && out.note === undefined ? 'Nothing to change.' : out;
}

/** The changes made, as before and after; null when the error is not there. A string says why it was refused. */
export async function changeError(change: ErrorChange, by: { id: string; name: string }, now: number): Promise<{ title: string; changes: Record<string, { from: unknown; to: unknown }>; assigned: { id: string; name: string } | null } | string | null> {
  let person: { id: string; name: string } | null = null;
  if (change.assignee) {
    // Somebody who cannot open the error cannot work on it.
    const context = await authenticateUserById(change.assignee).catch(() => null);
    if (!context) return 'This person cannot be assigned: their account is not active.';
    if (!monitoringRightsFrom((action, resource) => hasPermission(context.access, resource, action)).errors) return `${context.userName} may not open Errors. Give them Server Monitoring › Errors › View first.`;
    person = { id: context.userId, name: context.userName };
  }
  return db().runTransaction(async (transaction) => {
    const document = await transaction.get(errorRef(change.id));
    if (!document.exists) return null;
    const group = readGroup(document.data()!);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const update: Record<string, unknown> = {};
    if (change.status && change.status !== group.status) {
      changes.status = { from: ERROR_STATUSES[group.status], to: ERROR_STATUSES[change.status] };
      Object.assign(update, { status: change.status, ...(change.status === 'resolved' ? { resolvedAt: now, resolvedRevision: group.lastRevision } : {}) });
    }
    if (change.assignee !== undefined && (person?.id ?? null) !== (group.assignee?.id ?? null)) {
      changes.assignee = { from: group.assignee?.name ?? null, to: person?.name ?? null };
      update.assignee = person;
    }
    if (change.note) {
      const note = { id: randomUUID(), at: now, byId: by.id, by: by.name, text: redactText(change.note, { max: NOTE_MAX }) };
      changes.note = { from: null, to: note.text };
      update.notes = [...group.notes, note].slice(-100);
    }
    if (Object.keys(update).length) transaction.set(errorRef(change.id), update, { merge: true });
    return { title: `${group.type}: ${group.text}`.slice(0, 200), changes, assigned: changes.assignee ? person : null };
  });
}
