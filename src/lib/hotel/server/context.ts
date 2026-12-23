import 'server-only';

/**
 * Who is calling, what they may do at each hotel, and the write helpers every service shares:
 * stamps, running numbers, request ids and the field-by-field history.
 */

import { AccessDeniedError, authenticateAccessViewingAs, type AccessRequestContext } from '@/lib/access-control-server';
import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { resolveHotelRights, rightsAllow, HOTEL_ACTION_KEYS, HOTEL_ACTIONS, type HotelAction, type HotelRights } from '../access';
import { HotelRuleError } from '../domain';
import { formFields, validateFields, type FieldDef, type FormKey, type FormValues } from '../forms';
import type { HotelSettings } from '../settings';
import { dateKey, stripUndefined, type FileRef, type HistoryEntry, type HotelProperty, type Stamped } from '../types';
import { col, properties, settingsFor } from './store';

export { HotelRuleError as HotelError };

export interface HotelContext extends Pick<AccessRequestContext, 'userId' | 'userName' | 'userEmail' | 'organizationId' | 'access'> {
  employeeId: string | null;
  rights: HotelRights;
  settings: HotelSettings;
  now: string;
  today: string;
  ipAddress?: string;
  userAgent?: string;
}

export async function hotelContext(request: Request): Promise<HotelContext> {
  const base = await authenticateAccessViewingAs(request);
  const [settings, hotels, directory] = await Promise.all([settingsFor(base.organizationId), properties(base.organizationId), userDirectory()]);
  const rights = resolveHotelRights(base.access, base.userId, hotels, settings.roleActions);
  if (!rights.moduleAccess) throw new AccessDeniedError('You do not have access to Hotel Management. Ask to be added to a hotel’s team.');
  const now = new Date().toISOString();
  return {
    userId: base.userId, userName: base.userName, userEmail: base.userEmail, organizationId: base.organizationId, access: base.access,
    employeeId: directory.get(base.userId)?.employeeId || null,
    rights, settings, now, today: dateKey(now),
    ipAddress: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined,
    userAgent: request.headers.get('user-agent')?.slice(0, 200) ?? undefined,
  };
}

/** A scheduled job acts for the system: every hotel, no person. */
export async function systemContext(organizationId: string, now: string): Promise<HotelContext> {
  return { userId: 'system', userName: 'System', userEmail: null, organizationId, access: {} as HotelContext['access'], employeeId: null, rights: { granted: HOTEL_ACTION_KEYS, allHotels: true, moduleAccess: true, byHotel: Object.fromEntries((await properties(organizationId)).map((hotel) => [hotel.id, HOTEL_ACTION_KEYS])) }, settings: await settingsFor(organizationId), now, today: dateKey(now) };
}

export const may = (context: HotelContext, action: HotelAction, hotelId?: string | null) => rightsAllow(context.rights, action, hotelId);
export function need(context: HotelContext, action: HotelAction, hotelId?: string | null): void {
  if (!may(context, action, hotelId)) throw new HotelRuleError(`You are not allowed to do this${hotelId ? ' at this hotel' : ''}: it needs “${HOTEL_ACTIONS[action][2]}”.`, 403);
}
/** The hotels a list may cover: those where the action is allowed, narrowed to the one asked for. */
export function hotelsFor(context: HotelContext, action: HotelAction, hotelId?: string | null): Set<string> {
  const allowed = Object.keys(context.rights.byHotel).filter((id) => may(context, action, id));
  if (hotelId && !allowed.includes(hotelId)) throw new HotelRuleError('You do not have access to that hotel.', 403);
  return new Set(hotelId ? [hotelId] : allowed);
}

export async function hotelById(context: HotelContext, hotelId: string | null | undefined): Promise<HotelProperty> {
  const hotel = hotelId ? (await properties(context.organizationId)).find((entry) => entry.id === hotelId) : undefined;
  if (!hotel) throw new HotelRuleError('Choose a hotel.', 400, { fields: { hotelId: 'Choose a hotel.' } });
  return hotel;
}

/* ── input ── */

export type Body = Record<string, unknown>;
export const str = (body: Body, key: string, max = 1000): string | null => {
  const value = body[key];
  if (value === null || value === undefined) return null;
  const clean = String(value).trim().slice(0, max);
  return clean || null;
};
export function needText(body: Body, key: string, label: string, max = 1000): string {
  const value = str(body, key, max);
  if (!value) throw new HotelRuleError(`${label} is required.`, 400, { fields: { [key]: `${label} is required.` } });
  return value;
}
export const amount = (body: Body, key: string, label: string): number | null => {
  const value = body[key];
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1e12) throw new HotelRuleError(`${label} must be a number, zero or more.`, 400, { fields: { [key]: `${label} must be a number, zero or more.` } });
  return number;
};

/** The id the browser gave a new record. Sending the same request twice writes one record. */
export function requestId(body: Body): string {
  const id = String(body.clientRequestId ?? '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new HotelRuleError('The request has no id. Reload the page and try again.');
  return id;
}

/** Validate a form as the company has set it up; files are checked against real uploads. */
export async function readForm(context: HotelContext, form: FormKey, body: Body, extra: FieldDef[] = []): Promise<FormValues> {
  const { values, errors } = validateFields([...formFields(form, context.settings.fields), ...extra], body);
  if (Object.keys(errors).length) throw new HotelRuleError(Object.values(errors).join(' '), 400, { fields: errors });
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value) && value.length && typeof value[0] === 'object') values[key] = await checkedFiles(context, value);
  }
  return values;
}

/** Only files this organisation uploaded, at a hotel the caller may see, under their stored names. */
export async function checkedFiles(context: HotelContext, given: unknown): Promise<FileRef[]> {
  const ids = [...new Set((Array.isArray(given) ? given : []).map((entry) => String((entry as FileRef)?.id ?? '')).filter(Boolean))].slice(0, 30);
  if (!ids.length) return [];
  const snapshots = await Promise.all(ids.map((id) => col('uploads').doc(id).get()));
  return snapshots.map((snapshot) => {
    const data = snapshot.data();
    const mine = data?.createdById === context.userId || (data?.hotelIds as string[] | undefined)?.some((id) => context.rights.byHotel[id]);
    if (!data || data.organizationId !== context.organizationId || !mine) throw new HotelRuleError('One of the files was not found. Attach it again.');
    return { id: snapshot.id, name: String(data.name), contentType: String(data.contentType) };
  });
}

/* ── writing ── */

export const stampNew = (context: HotelContext) => ({ organizationId: context.organizationId, createdAt: context.now, createdById: context.userId, createdByName: context.userName, updatedAt: context.now, updatedById: context.userId, updatedByName: context.userName });
export const stampEdit = (context: HotelContext) => ({ updatedAt: context.now, updatedById: context.userId, updatedByName: context.userName });

type Tx = FirebaseFirestore.Transaction;
type Ref = FirebaseFirestore.DocumentReference;

/** Read a record inside the transaction; another organisation's is as good as missing. */
export async function readRecord<T extends Stamped>(tx: Tx, context: HotelContext, collection: Parameters<typeof col>[0], id: string, what: string): Promise<{ ref: Ref; row: T }> {
  if (!id || id.includes('/')) throw new HotelRuleError(`That ${what} was not found.`, 404);
  const ref = col(collection).doc(id);
  const snapshot = await tx.get(ref);
  const row = snapshot.exists ? ({ ...snapshot.data(), id: snapshot.id } as T) : null;
  if (!row || row.organizationId !== context.organizationId) throw new HotelRuleError(`That ${what} was not found.`, 404);
  return { ref, row };
}

/** The next running number. Reads now; the returned `take` writes it, after the transaction's reads. */
export async function nextNumber(tx: Tx, context: HotelContext, prefix: string, hotelCode?: string): Promise<{ number: string; take: () => void }> {
  const ref = col('counters').doc([context.organizationId, prefix, hotelCode].filter(Boolean).join('_'));
  const next = Number((await tx.get(ref)).data()?.value ?? 0) + 1;
  return { number: [prefix, hotelCode, String(next).padStart(5, '0')].filter(Boolean).join('-'), take: () => void tx.set(ref, { value: next, updatedAt: context.now }) };
}

const SKIP = new Set(['updatedAt', 'updatedById', 'updatedByName', 'createdAt', 'createdById', 'createdByName', 'events', 'id', 'organizationId']);
export function changesBetween(before: Record<string, unknown> | null, after: Record<string, unknown>): HistoryEntry['changes'] {
  return Object.keys(after)
    .filter((key) => !SKIP.has(key) && JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after[key] ?? null))
    .map((key) => ({ field: key, from: before?.[key] ?? null, to: after[key] ?? null }))
    // A long list (verification lines) would push the entry past Firestore's size limit.
    .map((change) => (JSON.stringify(change).length > 20_000 ? { field: change.field, from: '(long list)', to: '(long list)' } : change));
}

export interface HistoryInput { type: string; id: string; ref: string; hotelId: string | null; action: string; before?: Record<string, unknown> | null; after?: Record<string, unknown>; reason?: string | null }
/** One history entry, in the same transaction as the change it records. */
export function history(tx: Pick<Tx, 'set'>, context: HotelContext, input: HistoryInput): void {
  const entry = { organizationId: context.organizationId, hotelId: input.hotelId, recordType: input.type, recordId: input.id, recordRef: input.ref, action: input.action, changes: input.after ? changesBetween(input.before ?? null, input.after) : [], reason: input.reason ?? null, userId: context.userId, userName: context.userName, employeeId: context.employeeId, at: context.now };
  (tx.set as (ref: Ref, data: object) => unknown)(col('history').doc(), stripUndefined(entry));
}
