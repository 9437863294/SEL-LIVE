import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';

import { getFirebaseAdminFirestore } from './firebase-admin';
import { WINDOWS_AGENT_COLLECTIONS, windowsAgentIds } from './windows-agent';
import { AgentRequestError, writeAudit } from './windows-agent-server';
import {
  NOTIFICATION_RECEIPT_RANK,
  type AgentNotificationAction,
  type AgentNotificationPriority,
  type AgentNotificationTarget,
  type AgentNotificationType,
  type NotificationReceiptStatus,
  type WindowsNotification,
  type WindowsNotificationReceipt,
} from './windows-agent-model';

/**
 * Desktop notifications: raising them, resolving who gets them, delivering them to the agent and
 * tracking what happened to each one (§23, §38, §39).
 *
 * ── Why the agent polls instead of being pushed to ─────────────────────────────────────────────
 *
 * §42 offers FCM, WebSockets, SignalR or Firestore listeners and asks for the most appropriate.
 * The answer here is **the heartbeat**, with a targeted fetch behind it, and it is worth saying
 * why rather than leaving it looking like the lazy option.
 *
 * An office PC sits behind NAT on a corporate LAN and cannot be connected to. Every push option
 * therefore means the *agent* holding a connection open to something. A SignalR hub means running
 * and scaling a second stateful service, on a host (Firebase App Hosting) built for stateless
 * request handling, and it means that service being reachable, authenticated and monitored — a
 * substantial new operational surface whose only job is to save up to ninety seconds of latency
 * on a notification that says a purchase requisition needs approving. FCM means embedding a
 * Firebase messaging client in a desktop executable, which is not a supported configuration.
 *
 * The heartbeat already runs every 90 seconds, already carries authentication, and already returns
 * a payload. Putting the pending notification ids on it costs nothing and adds no failure mode
 * that does not already exist: if the heartbeat is broken, the agent is offline anyway. Worst-case
 * latency is one interval, and an installation that wants it tighter lowers the interval on one
 * policy field.
 *
 * The one case where that is genuinely too slow — a meeting starting in five minutes — is handled
 * by *scheduling*, not by pushing: the reminder is raised with `startAt` set to when it should
 * appear, so the agent fetches it in advance and pops it at the right second even if the network
 * has dropped by then.
 *
 * ── Receipts move forwards only ────────────────────────────────────────────────────────────────
 *
 * §39's lifecycle is a ladder, and agents report out of order — a toast that was displayed, then
 * clicked, can easily arrive as CLICKED before DISPLAYED if the first report failed and was
 * retried. `NOTIFICATION_RECEIPT_RANK` is what stops a late DELIVERED from demoting a receipt that
 * has already been ACKNOWLEDGED, which would quietly corrupt the §39 delivery report.
 */

/** How many notifications one agent fetch may return. */
const MAX_FETCH = 25;

/** How many open receipts one fetch reads: scheduled and snoozed ones must not crowd out what is due. */
const MAX_OPEN_RECEIPTS = 200;

/** Nobody needs to see a notification raised a fortnight ago on next login. */
const MAX_AGE_DAYS = 14;

/** How far ahead an alert may be scheduled, and how long after its start it may still be shown. */
const MAX_PLAN_DAYS = 90;

const DAY_MS = 86_400_000;

/** Raised, and not yet shown to the person or put off by them. */
const OPEN_STATUSES: readonly NotificationReceiptStatus[] = ['CREATED', 'SENT', 'DELIVERED', 'SNOOZED'];

const NOTIFICATION_TYPES: readonly AgentNotificationType[] = [
  'TASK', 'APPROVAL', 'REMINDER', 'MEETING', 'HR', 'FINANCE', 'PROJECT', 'ANNOUNCEMENT', 'DOCUMENT', 'SYSTEM',
];
const NOTIFICATION_PRIORITIES: readonly AgentNotificationPriority[] = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'];
const NOTIFICATION_ACTIONS: readonly AgentNotificationAction['action'][] = ['OPEN', 'SNOOZE', 'ACKNOWLEDGE', 'DISMISS', 'LINK'];

export interface RaiseNotificationInput {
  type: AgentNotificationType;
  priority?: AgentNotificationPriority;
  title: string;
  message: string;
  deepLink?: string | null;
  actions?: AgentNotificationAction[];
  target: AgentNotificationTarget;
  module: string;
  itemId?: string | null;
  itemRef?: string | null;
  startAt?: string;
  expiresAt?: string | null;
  requireAcknowledgement?: boolean;
  actor: { userId: string; userName: string };
  /** Supply to make the raise idempotent — the same id raised twice updates rather than duplicates. */
  notificationId?: string;
}

/**
 * Validate a deep link before it is stored.
 *
 * §23 wants the exact record, and a notification is a *clickable* thing arriving on a desktop, so
 * an attacker who could set an absolute URL would have a one-click phishing primitive pointed at
 * every employee. Only same-origin absolute paths are accepted: it must begin with a single `/`,
 * and `//evil.example` — which a browser reads as protocol-relative and would happily navigate to
 * — is rejected along with everything else that is not a path.
 */
export function sanitizeDeepLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/')) return null;
  if (trimmed.startsWith('//')) return null;
  if (trimmed.includes('\\')) return null;
  return trimmed.slice(0, 500);
}

/** The ids of a target list as it arrived in a request: text only, each once. */
function idList(value: unknown, most: number, what: string): string[] {
  if (!Array.isArray(value)) return [];
  const ids = [...new Set(value.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim()).filter(Boolean))];
  if (ids.length > most) throw new AgentRequestError(`Choose at most ${most} ${what}.`, 400);
  return ids;
}

/** A target out of a request body: known lists only, and "everybody" never mixed with the rest. */
export function readTarget(raw: unknown): AgentNotificationTarget {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (input.allEmployees === true) return { allEmployees: true };
  const target: AgentNotificationTarget = {};
  const userIds = idList(input.userIds, 500, 'people');
  const departmentIds = idList(input.departmentIds, 50, 'departments');
  const roles = idList(input.roles, 20, 'roles');
  const deviceIds = idList(input.deviceIds, 200, 'computers');
  if (userIds.length) target.userIds = userIds;
  if (departmentIds.length) target.departmentIds = departmentIds;
  if (roles.length) target.roles = roles;
  if (deviceIds.length) target.deviceIds = deviceIds;
  if (!Object.keys(target).length) throw new AgentRequestError('Choose who the alert is for.', 400);
  return target;
}

const lower = (value: unknown): string => String(value ?? '').trim().toLowerCase();

/**
 * The people of some departments.
 *
 * A department is recorded in up to three places and an account may have only one of them: its own
 * `departmentId` (older accounts), the department attached in Access Management, and the department
 * HR holds for the employee behind it. New accounts are created without the first, so asking for
 * that alone reached nobody. Anybody any of the three places in the department is included.
 */
async function departmentMembers(departmentIds: readonly string[]): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const firestore = getFirebaseAdminFirestore();
  const [users, departments, grants] = await Promise.all([
    firestore.collection('users').get(),
    firestore.getAll(...departmentIds.map((id) => firestore.collection('departments').doc(id))),
    Promise.all(departmentIds.map((id) => firestore.collection('accessGrants').where('departmentIds', 'array-contains', id).get())),
  ]);

  const names = [...new Set(departments.map((doc) => String(doc.get('name') ?? '').trim()).filter(Boolean))];
  const employees = await Promise.all(
    names.flatMap((name) => ['employees', 'greythrCurrentRoster'].map((source) => firestore.collection(source).where('department', '==', name).get())),
  );

  const wanted = new Set(departmentIds);
  const granted = new Set(grants.flatMap((snapshot) => snapshot.docs.map((doc) => doc.id)));
  const hrKeys = new Set<string>();
  for (const doc of employees.flatMap((snapshot) => snapshot.docs)) {
    for (const key of [doc.id, doc.get('employeeId'), doc.get('employeeNo'), doc.get('email')]) if (lower(key)) hrKeys.add(lower(key));
  }

  return users.docs.filter(
    (doc) =>
      wanted.has(String(doc.get('departmentId') ?? '')) ||
      granted.has(doc.id) ||
      [doc.get('employeeId'), doc.get('employeeNo'), doc.get('email')].some((key) => lower(key) && hrKeys.has(lower(key))),
  );
}

/**
 * Resolve §38's targeting to concrete user ids.
 *
 * Resolved at raise time, not at delivery time, for the same reason the central notification
 * system resolves roles at write time: delivery should reflect who held the role when the event
 * happened. Somebody who joins a department tomorrow does not need this morning's alert, and
 * somebody who left should still have it in their trail.
 *
 * A list that cannot be read fails the send. Leaving it out would send to part of the target and
 * report a complete delivery.
 */
export async function resolveNotificationRecipients(
  target: AgentNotificationTarget,
): Promise<{ userIds: string[]; userNames: Map<string, string> }> {
  const firestore = getFirebaseAdminFirestore();
  const ids = new Set<string>(Array.isArray(target.userIds) ? target.userIds : []);
  const names = new Map<string, string>();

  const addPeople = (docs: readonly FirebaseFirestore.QueryDocumentSnapshot[]) => {
    for (const doc of docs) {
      if (doc.get('status') === 'Inactive') continue;
      ids.add(doc.id);
      names.set(doc.id, String(doc.get('name') || doc.get('email') || 'User'));
    }
  };

  try {
    if (target.allEmployees) addPeople((await firestore.collection('users').where('status', '==', 'Active').get()).docs);
    for (const role of target.roles ?? []) addPeople((await firestore.collection('users').where('role', '==', role).get()).docs);
    if (target.departmentIds?.length) addPeople(await departmentMembers(target.departmentIds));

    // A device target means "whoever is signed in there" — resolved through the device document
    // rather than through a session, so a notification aimed at a PC still reaches the person who
    // signs in next rather than vanishing because nobody was logged in when it was raised.
    for (const deviceId of target.deviceIds ?? []) {
      const device = await firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(deviceId).get();
      const assigned = device.get('assignedUserIds');
      const lastSeen = device.get('lastSeenUserId');
      if (Array.isArray(assigned)) for (const userId of assigned) ids.add(String(userId));
      if (lastSeen) ids.add(String(lastSeen));
    }

    // Fill in names for ids that came in directly rather than from a query.
    const missing = [...ids].filter((id) => !names.has(id));
    for (let index = 0; index < missing.length; index += 100) {
      const docs = await firestore.getAll(...missing.slice(index, index + 100).map((id) => firestore.collection('users').doc(id)));
      for (const doc of docs) {
        if (!doc.exists || doc.get('status') === 'Inactive') ids.delete(doc.id);
        else names.set(doc.id, String(doc.get('name') || doc.get('email') || 'User'));
      }
    }
  } catch (error) {
    console.error('[windows-agent] Recipients could not be resolved:', error);
    throw new AgentRequestError('The list of recipients could not be read, so nothing was sent. Try again.', 503);
  }

  return { userIds: [...ids], userNames: names };
}

/** When an alert starts and stops being shown, as ISO instants. Refuses what could never be seen. */
function planOf(input: Pick<RaiseNotificationInput, 'startAt' | 'expiresAt'>, now: Date): { startAt: string; expiresAt: string } {
  const instant = (value: string, what: string): number => {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) throw new AgentRequestError(`The ${what} is not a date and time.`, 400);
    return ms;
  };
  const start = Math.max(now.getTime(), input.startAt ? instant(input.startAt, 'start') : 0);
  if (start > now.getTime() + MAX_PLAN_DAYS * DAY_MS) throw new AgentRequestError(`An alert can be scheduled at most ${MAX_PLAN_DAYS} days ahead.`, 400);
  // Without an end of its own an alert would stay open for ever for anybody who never signs in.
  const end = input.expiresAt ? instant(input.expiresAt, 'end') : start + MAX_AGE_DAYS * DAY_MS;
  if (end <= start) throw new AgentRequestError('The alert must stop being shown after it starts, and in the future.', 400);
  if (end > start + MAX_PLAN_DAYS * DAY_MS) throw new AgentRequestError(`An alert can be shown for at most ${MAX_PLAN_DAYS} days.`, 400);
  return { startAt: new Date(start).toISOString(), expiresAt: new Date(end).toISOString() };
}

/** The buttons of an alert. A field left out is left out: Firestore refuses `undefined`. */
function actionsOf(raw: readonly AgentNotificationAction[] | undefined): AgentNotificationAction[] {
  return (raw ?? [])
    .filter((action) => action && NOTIFICATION_ACTIONS.includes(action.action))
    .slice(0, 4)
    .map((action) => {
      const minutes = Number(action.snoozeMinutes);
      return {
        label: String(action.label || 'Open').slice(0, 40),
        action: action.action,
        deepLink: sanitizeDeepLink(action.deepLink),
        ...(Number.isFinite(minutes) && minutes > 0 ? { snoozeMinutes: Math.min(1440, Math.max(1, Math.round(minutes))) } : {}),
      };
    });
}

/**
 * Raise a desktop notification and create a receipt per recipient.
 *
 * Receipts are created up front, at `CREATED`, rather than on first delivery. That is what makes
 * the §39 report able to say "delivered to 38 of 41" — without a row per intended recipient there
 * is no denominator, and "38 delivered" alone cannot distinguish a complete delivery from a
 * three-PC outage.
 */
export async function raiseAgentNotification(
  input: RaiseNotificationInput,
): Promise<{ notificationId: string; recipients: number }> {
  const firestore = getFirebaseAdminFirestore();
  const title = String(input.title || '').trim().slice(0, 120);
  const message = String(input.message || '').trim().slice(0, 1000);
  if (!title) throw new AgentRequestError('A title is required.', 400);
  if (!message) throw new AgentRequestError('A message is required.', 400);
  if (!NOTIFICATION_TYPES.includes(input.type)) throw new AgentRequestError('That is not a kind of alert.', 400);
  const priority = input.priority ?? 'NORMAL';
  if (!NOTIFICATION_PRIORITIES.includes(priority)) throw new AgentRequestError('That is not a priority.', 400);
  const deepLink = sanitizeDeepLink(input.deepLink);
  // Dropped silently, the alert would arrive with nothing to open.
  if (input.deepLink?.trim() && !deepLink) throw new AgentRequestError('The page must be a path inside SEL LIVE, starting with one slash.', 400);
  const now = new Date();
  const { startAt, expiresAt } = planOf(input, now);

  const { userIds, userNames } = await resolveNotificationRecipients(input.target);
  if (!userIds.length) throw new AgentRequestError('No active person matches that choice, so nothing was sent.', 400);

  const nowIso = now.toISOString();
  const ref = input.notificationId
    ? firestore.collection(WINDOWS_AGENT_COLLECTIONS.notifications).doc(input.notificationId)
    : firestore.collection(WINDOWS_AGENT_COLLECTIONS.notifications).doc();

  const document: Omit<WindowsNotification, 'id'> & { sweepAt: string } = {
    type: input.type,
    priority,
    title,
    message,
    deepLink,
    actions: actionsOf(input.actions),
    target: input.target,
    recipientUserIds: userIds,
    module: input.module,
    itemId: input.itemId ?? null,
    itemRef: input.itemRef ?? null,
    startAt,
    expiresAt,
    // What the expiry job looks for. Cleared once its receipts are settled, so a finished alert is
    // never read again and can never keep the ones after it from being reached.
    sweepAt: expiresAt,
    requireAcknowledgement: input.requireAcknowledgement === true,
    createdAtIso: nowIso,
    deliveryCounts: {
      recipients: userIds.length,
      delivered: 0,
      displayed: 0,
      clicked: 0,
      acknowledged: 0,
      expired: 0,
      failed: 0,
    },
    createdAt: FieldValue.serverTimestamp() as never,
    createdBy: input.actor.userId,
    createdByName: input.actor.userName,
  };

  await ref.set(document, { merge: true });

  // Receipts in chunks of 400: a broadcast to a whole company is more than one batch's worth.
  const receipts = firestore.collection(WINDOWS_AGENT_COLLECTIONS.notificationReceipts);
  for (let index = 0; index < userIds.length; index += 400) {
    const batch = firestore.batch();
    for (const userId of userIds.slice(index, index + 400)) {
      batch.set(
        receipts.doc(windowsAgentIds.notificationReceipt(ref.id, userId)),
        {
          notificationId: ref.id,
          userId,
          userName: userNames.get(userId) ?? 'User',
          deviceId: null,
          status: 'CREATED' satisfies NotificationReceiptStatus,
          createdAt: nowIso,
          // The alert's own times, so a fetch can pass over one that is not due without reading it.
          startAt,
          expiresAt,
          sentAt: null,
          deliveredAt: null,
          displayedAt: null,
          clickedAt: null,
          acknowledgedAt: null,
          snoozedUntil: null,
          failureReason: null,
        },
        { merge: true },
      );
    }
    await batch.commit();
  }

  await writeAudit({
    action: 'NOTIFICATION_SENT',
    actorId: input.actor.userId,
    actorName: input.actor.userName,
    targetType: 'notification',
    targetId: ref.id,
    targetLabel: title,
    newValue: { type: input.type, recipients: userIds.length, target: input.target, startAt, expiresAt },
  });

  return { notificationId: ref.id, recipients: userIds.length };
}

export interface PendingNotification {
  id: string;
  type: AgentNotificationType;
  priority: AgentNotificationPriority;
  title: string;
  message: string;
  deepLink: string | null;
  actions: AgentNotificationAction[];
  requireAcknowledgement: boolean;
  module: string;
  itemRef: string | null;
  startAt: string;
}

/**
 * What this user's agent should show next.
 *
 * Driven by the *receipt*, not by the notification: "what has this person not yet seen" is a
 * query on one indexed collection keyed by user, whereas asking it of the notifications themselves
 * would mean scanning everything raised recently and testing each one's recipient array.
 *
 * A snoozed receipt is skipped until its `snoozedUntil` passes, which is how §23's "Remind later"
 * works without a scheduler.
 *
 * What is not due — scheduled, over, withdrawn — is passed over before the list is cut to
 * `MAX_FETCH`, and what is long over is closed, so neither can keep a new alert from being shown.
 */
export async function fetchPendingNotifications(options: {
  userId: string;
  now?: Date;
}): Promise<PendingNotification[]> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const oldestIso = new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS).toISOString();

  const receipts = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.notificationReceipts)
    .where('userId', '==', options.userId)
    .where('status', 'in', [...OPEN_STATUSES])
    .limit(MAX_OPEN_RECEIPTS)
    .get()
    .catch(() => null);
  if (!receipts || receipts.empty) return [];

  // Receipts written before alerts had an end of their own carry neither time; their age decides.
  const isOver = (doc: FirebaseFirestore.QueryDocumentSnapshot): boolean => {
    const expiresAt = doc.get('expiresAt');
    return expiresAt ? String(expiresAt) <= nowIso : String(doc.get('createdAt') || '') < oldestIso;
  };
  const over = receipts.docs.filter((doc) => isOver(doc) && !doc.get('expiresAt'));
  if (over.length) await closeReceipts(over.map((doc) => doc.ref)).catch(() => 0);

  const due = receipts.docs.filter((doc) => {
    if (isOver(doc)) return false;
    if (String(doc.get('startAt') || '') > nowIso) return false; // scheduled for later — §25's meeting reminders
    const snoozedUntil = doc.get('snoozedUntil');
    return !snoozedUntil || String(snoozedUntil) <= nowIso;
  });
  if (!due.length) return [];

  const docs = await firestore.getAll(
    ...due.map((doc) => firestore.collection(WINDOWS_AGENT_COLLECTIONS.notifications).doc(String(doc.get('notificationId')))),
  );

  const out: PendingNotification[] = [];
  for (const doc of docs) {
    if (!doc.exists || doc.get('cancelledAt')) continue;
    const startAt = String(doc.get('startAt') || doc.get('createdAtIso') || '');
    if (startAt && startAt > nowIso) continue;
    const expiresAt = doc.get('expiresAt');
    if (expiresAt && String(expiresAt) <= nowIso) continue;
    out.push({
      id: doc.id,
      type: doc.get('type'),
      priority: doc.get('priority') || 'NORMAL',
      title: String(doc.get('title') || ''),
      message: String(doc.get('message') || ''),
      deepLink: doc.get('deepLink') ?? null,
      actions: doc.get('actions') ?? [],
      requireAcknowledgement: doc.get('requireAcknowledgement') === true,
      module: String(doc.get('module') || ''),
      itemRef: doc.get('itemRef') ?? null,
      startAt,
    });
  }

  const priorityRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
  return out
    .sort((left, right) => {
      const byPriority = (priorityRank[left.priority] ?? 2) - (priorityRank[right.priority] ?? 2);
      return byPriority !== 0 ? byPriority : left.startAt.localeCompare(right.startAt);
    })
    .slice(0, MAX_FETCH);
}

const STATUS_FIELD: Partial<Record<NotificationReceiptStatus, string>> = {
  SENT: 'sentAt',
  DELIVERED: 'deliveredAt',
  DISPLAYED: 'displayedAt',
  CLICKED: 'clickedAt',
  ACKNOWLEDGED: 'acknowledgedAt',
};

const COUNTER_FIELD: Partial<Record<NotificationReceiptStatus, string>> = {
  DELIVERED: 'deliveryCounts.delivered',
  DISPLAYED: 'deliveryCounts.displayed',
  CLICKED: 'deliveryCounts.clicked',
  ACKNOWLEDGED: 'deliveryCounts.acknowledged',
  EXPIRED: 'deliveryCounts.expired',
  FAILED: 'deliveryCounts.failed',
};

/** What a person did with an alert proves it was shown; anything reported from a PC proves it arrived. */
const IMPLIES: Partial<Record<NotificationReceiptStatus, NotificationReceiptStatus[]>> = {
  DISPLAYED: ['DELIVERED'],
  FAILED: ['DELIVERED'],
  SNOOZED: ['DELIVERED', 'DISPLAYED'],
  DISMISSED: ['DELIVERED', 'DISPLAYED'],
  CLICKED: ['DELIVERED', 'DISPLAYED'],
  ACKNOWLEDGED: ['DELIVERED', 'DISPLAYED'],
};

/**
 * Record what the agent did with a notification.
 *
 * Refuses to move a receipt backwards, and counts each stage once, by whether its time is already
 * filled in — so an agent that retries the same acknowledgement ten times, or shows an alert again
 * after a snooze, leaves the delivery report showing one, not ten.
 */
export async function recordNotificationReceipt(options: {
  notificationId: string;
  userId: string;
  deviceId: string | null;
  status: NotificationReceiptStatus;
  snoozeMinutes?: number;
  failureReason?: string | null;
  now?: Date;
}): Promise<{ applied: boolean }> {
  const firestore = getFirebaseAdminFirestore();
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const ref = firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.notificationReceipts)
    .doc(windowsAgentIds.notificationReceipt(options.notificationId, options.userId));

  const counted = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return null;

    const current = (snapshot.get('status') || 'CREATED') as NotificationReceiptStatus;
    const currentRank = NOTIFICATION_RECEIPT_RANK[current] ?? 0;
    const nextRank = NOTIFICATION_RECEIPT_RANK[options.status] ?? 0;
    // "Remind me again" twice is two real events, and a snooze that has run out ends by being shown.
    // One still running is not ended by a late report of the showing before it.
    const isRepeat = options.status === 'SNOOZED'
      || (current === 'SNOOZED' && options.status === 'DISPLAYED' && String(snapshot.get('snoozedUntil') || '') <= nowIso);
    if (nextRank < currentRank || (nextRank === currentRank && !isRepeat)) return null;

    const update: Record<string, unknown> = { status: options.status, deviceId: options.deviceId, snoozedUntil: null };
    const stages: NotificationReceiptStatus[] = [];
    for (const stage of [...(IMPLIES[options.status] ?? []), options.status]) {
      const field = STATUS_FIELD[stage];
      // The first time each stage was reached is the one that is kept, and counted.
      if (field && snapshot.get(field)) continue;
      if (field) update[field] = nowIso;
      if (COUNTER_FIELD[stage]) stages.push(stage);
    }
    if (options.status === 'SNOOZED') {
      const minutes = Math.min(1440, Math.max(1, Math.round(Number(options.snoozeMinutes) || 15)));
      update.snoozedUntil = new Date(now.getTime() + minutes * 60_000).toISOString();
    }
    if (options.status === 'FAILED') update.failureReason = options.failureReason ?? 'Unknown';

    transaction.update(ref, update);
    return stages;
  });

  if (counted?.length) {
    await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.notifications)
      .doc(options.notificationId)
      .update(Object.fromEntries(counted.map((stage) => [COUNTER_FIELD[stage] as string, FieldValue.increment(1)])))
      .catch(() => {});
  }

  return { applied: counted !== null };
}

/**
 * Close receipts nobody will act on any more. Each is read again inside the transaction, so one the
 * person answered a moment ago keeps its answer. Counted on its alert.
 */
async function closeReceipts(refs: readonly FirebaseFirestore.DocumentReference[]): Promise<number> {
  const firestore = getFirebaseAdminFirestore();
  let closed = 0;
  for (let index = 0; index < refs.length; index += 200) {
    const perAlert = await firestore.runTransaction(async (transaction) => {
      const snapshots = await transaction.getAll(...refs.slice(index, index + 200));
      const counts = new Map<string, number>();
      for (const snapshot of snapshots) {
        if (!snapshot.exists || !OPEN_STATUSES.includes(snapshot.get('status'))) continue;
        transaction.update(snapshot.ref, { status: 'EXPIRED' satisfies NotificationReceiptStatus, snoozedUntil: null });
        const alert = String(snapshot.get('notificationId'));
        counts.set(alert, (counts.get(alert) ?? 0) + 1);
      }
      return counts;
    });
    for (const [alert, count] of perAlert) {
      closed += count;
      await firestore
        .collection(WINDOWS_AGENT_COLLECTIONS.notifications)
        .doc(alert)
        .update({ 'deliveryCounts.expired': FieldValue.increment(count) })
        .catch(() => {});
    }
  }
  return closed;
}

/** Close every open receipt of one alert, however many people it went to. */
async function closeAlert(notificationId: string): Promise<number> {
  const firestore = getFirebaseAdminFirestore();
  let closed = 0;
  for (;;) {
    const open = await firestore
      .collection(WINDOWS_AGENT_COLLECTIONS.notificationReceipts)
      .where('notificationId', '==', notificationId)
      .where('status', 'in', [...OPEN_STATUSES])
      .limit(400)
      .get();
    if (open.empty) return closed;
    const count = await closeReceipts(open.docs.map((doc) => doc.ref));
    closed += count;
    // Every one of them was answered in between: the next pass finds what is left, if anything.
    if (count === 0 && open.size < 400) return closed;
  }
}

/** Expire receipts for notifications whose window has closed. Run from the cron route. */
export async function expireStaleNotifications(options: { now?: Date; limit?: number } = {}): Promise<number> {
  const firestore = getFirebaseAdminFirestore();
  const nowIso = (options.now ?? new Date()).toISOString();
  const collection = firestore.collection(WINDOWS_AGENT_COLLECTIONS.notifications);
  const page = Math.max(1, options.limit ?? 50);

  let count = 0;
  let failed = 0;
  // Each alert leaves the query once it is settled, so every pass brings new ones. A run is capped
  // all the same; the next one carries on where it stopped.
  for (let pass = 0; pass < 20; pass += 1) {
    const over = await collection.where('sweepAt', '<=', nowIso).limit(page).get();
    if (over.empty) break;
    let settled = 0;
    for (const alert of over.docs) {
      try {
        count += await closeAlert(alert.id);
        await alert.ref.update({ sweepAt: null });
        settled += 1;
      } catch (error) {
        failed += 1;
        console.error(`[windows-agent] Alert ${alert.id} could not be expired:`, error);
      }
    }
    if (settled === 0 || over.size < page) break;
  }
  if (failed && !count) throw new Error(`${failed} expired alerts could not be settled.`);
  return count;
}

/**
 * Stop an alert reaching the computers that have not shown it yet (§38). It cannot be taken off a
 * screen it is already on. The caller has checked who may do this.
 */
export async function cancelAgentNotification(options: {
  notificationId: string;
  actor: { userId: string; userName: string };
}): Promise<{ cancelled: number }> {
  const firestore = getFirebaseAdminFirestore();
  const ref = firestore.collection(WINDOWS_AGENT_COLLECTIONS.notifications).doc(options.notificationId);
  const nowIso = new Date().toISOString();

  // Stamped first: a PC asking while the receipts are being closed is already refused the alert.
  const title = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new AgentRequestError('That alert no longer exists.', 404);
    if (snapshot.get('cancelledAt')) throw new AgentRequestError('That alert was already cancelled.', 409);
    transaction.update(ref, {
      cancelledAt: nowIso,
      cancelledBy: options.actor.userId,
      cancelledByName: options.actor.userName,
      // Left for the expiry job in case this stops half-way.
      sweepAt: nowIso,
    });
    return String(snapshot.get('title') || 'Alert');
  });

  const cancelled = await closeAlert(options.notificationId);
  await ref.update({ sweepAt: null });
  await writeAudit({
    action: 'NOTIFICATION_CANCELLED',
    actorId: options.actor.userId,
    actorName: options.actor.userName,
    targetType: 'notification',
    targetId: options.notificationId,
    targetLabel: title,
    newValue: { notReached: cancelled },
  });
  return { cancelled };
}

/** A receipt with the name of the computer that last answered for it. */
export type NamedReceipt = WindowsNotificationReceipt & { deviceName: string | null };

/** Who one alert was for and how far it got with each, by name. */
export async function listNotificationReceipts(notificationId: string): Promise<NamedReceipt[]> {
  const firestore = getFirebaseAdminFirestore();
  const snapshot = await firestore
    .collection(WINDOWS_AGENT_COLLECTIONS.notificationReceipts)
    .where('notificationId', '==', notificationId)
    .limit(5000)
    .get();
  const rows = snapshot.docs.map((doc) => ({ ...(doc.data() as WindowsNotificationReceipt), id: doc.id }));

  const deviceIds = [...new Set(rows.map((row) => row.deviceId).filter((id): id is string => Boolean(id)))];
  const deviceNames = new Map<string, string>();
  for (let index = 0; index < deviceIds.length; index += 200) {
    const devices = await firestore.getAll(...deviceIds.slice(index, index + 200).map((id) => firestore.collection(WINDOWS_AGENT_COLLECTIONS.devices).doc(id)));
    for (const device of devices) if (device.exists) deviceNames.set(device.id, String(device.get('deviceName') || device.id));
  }
  return rows
    .map((row) => ({ ...row, deviceName: row.deviceId ? deviceNames.get(row.deviceId) ?? null : null }))
    .sort((left, right) => left.userName.localeCompare(right.userName));
}
