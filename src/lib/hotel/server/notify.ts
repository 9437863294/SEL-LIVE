import 'server-only';

/**
 * Telling people: in-app and push through the app's notification engine, email through its mailer.
 * Everything runs after the response and never throws. Each delivery is written to
 * `hotelNotificationLog`; a message with a `dedupeKey` reaches each person once.
 */

import { after } from 'next/server';

import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity } from '@/lib/activity-logger-server';
import { sendEmail } from '@/lib/mail';
import { dispatchNotificationOnce, dispatchNotificationServer } from '@/lib/notifications-server';
import { userDirectory } from '@/lib/employee-trips/server/lookups';
import type { HotelAction } from '../access';
import type { HotelContext } from './context';
import { col, db, properties } from './store';

export interface HotelMessage { userIds: string[]; title: string; body: string; link: string; type?: string; severity?: 'INFO' | 'WARNING' | 'CRITICAL'; email?: boolean; itemId?: string; itemRef?: string; hotelId?: string | null; dedupeKey?: string }
type Sender = Pick<HotelContext, 'organizationId' | 'now' | 'userId'>;

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://seltech.store').replace(/\/$/, '');
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string);
const safeKey = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);

/** Claims a one-time key; false when the work was already done. */
export async function once(key: string, now: string): Promise<boolean> {
  const ref = col('jobRuns').doc(safeKey(key));
  return db().runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false;
    tx.set(ref, { key, at: now });
    return true;
  });
}

export async function deliver(sender: Sender, message: HotelMessage): Promise<number> {
  const userIds = [...new Set(message.userIds.filter((id) => id && id !== sender.userId && id !== 'system'))];
  if (!userIds.length) return 0;
  let reached = 0;
  let emailed = 0;
  let error: string | null = null;
  try {
    const payload = { type: message.type ?? 'general', title: message.title, body: message.body, module: ACTIVITY_MODULES.HOTEL_MANAGEMENT, severity: message.severity ?? 'INFO', itemId: message.itemId, itemRef: message.itemRef, link: message.link, organizationId: sender.organizationId };
    // An absent optional field must not reach Firestore as `undefined`.
    const clean = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined)) as unknown as Parameters<typeof dispatchNotificationServer>[1];
    reached = message.dedupeKey ? await dispatchNotificationOnce({ userIds }, clean, `hotel_${message.dedupeKey}`) : await dispatchNotificationServer({ userIds }, clean);
    if (message.email && (!message.dedupeKey || (await once(`mail_${message.dedupeKey}`, sender.now)))) {
      const directory = await userDirectory();
      const to = userIds.map((id) => directory.get(id)).filter((user) => user?.active && user.email).map((user) => user!.email);
      if (to.length) {
        await sendEmail({ to, subject: message.title, text: `${message.body}\n\n${appUrl()}${message.link}`, html: `<p>${escapeHtml(message.body).replace(/\n/g, '<br>')}</p><p><a href="${appUrl()}${message.link}">Open in SEL Live</a></p>` });
        emailed = to.length;
      }
    }
  } catch (caught) {
    error = caught instanceof Error ? caught.message : 'unknown error';
    console.error('[hotel notify]', error);
  }
  if (reached || emailed || error) {
    try {
      await col('notificationLog').doc().set({ organizationId: sender.organizationId, at: sender.now, title: message.title, body: message.body, link: message.link, type: message.type ?? 'general', hotelId: message.hotelId ?? null, userIds, reached, emailed, dedupeKey: message.dedupeKey ?? null, error });
    } catch { /* the log must not undo a delivery */ }
  }
  return reached;
}

export function afterDeliver(context: Sender, messages: HotelMessage[]): void {
  if (messages.length) after(async () => { await Promise.all(messages.map((message) => deliver(context, message))); });
}

/** One row in the app-wide activity log; the field-level trail is `hotelHistory`. */
export function afterLog(context: HotelContext, action: string, recordId: string, recordRef: string, details: Record<string, unknown> = {}): void {
  after(() => logServerActivity({ userId: context.userId, userName: context.userName, userEmail: context.userEmail ?? undefined, employeeId: context.employeeId, module: ACTIVITY_MODULES.HOTEL_MANAGEMENT, action, details, recordId, recordRef, source: context.userId === 'system' ? 'cron' : 'api', ipAddress: context.ipAddress, userAgent: context.userAgent }));
}

/** The hotel's team members whose role there carries the action. */
export async function peopleWho(context: Pick<HotelContext, 'organizationId' | 'settings'>, action: HotelAction, hotelId: string): Promise<string[]> {
  const hotel = (await properties(context.organizationId)).find((entry) => entry.id === hotelId);
  return [...new Set((hotel?.members ?? []).filter((member) => context.settings.roleActions[member.role]?.includes(action)).map((member) => member.userId))];
}
export async function managersOf(context: Pick<HotelContext, 'organizationId'>, hotelId: string): Promise<string[]> {
  const hotel = (await properties(context.organizationId)).find((entry) => entry.id === hotelId);
  return [...new Set([hotel?.generalManagerId ?? '', ...(hotel?.members ?? []).filter((member) => member.role === 'Hotel General Manager').map((member) => member.userId)].filter(Boolean))];
}
