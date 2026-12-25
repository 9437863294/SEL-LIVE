/**
 * What a payment's notices say, who gets them and where they lead: the pure half of
 * src/lib/payment-notices.ts, so it runs under plain node for tests.
 *
 * A payment passes through three modules worked by different people, and the person who asked for it
 * rarely holds rights in the last two. So a requester is always sent to their own requests in
 * Expenses, a step's people to their step's page, and finance to the register in Daily Requisition.
 */

import { dailyStepSlug, formatDateKey, type DRNoticeKey } from './daily-requisition-settings.ts';
import { requisitionHref } from './requisition-progress.ts';

export type PaymentNoticeEvent = DRNoticeKey;

export interface PaymentNotice {
  event: PaymentNoticeEvent;
  requisition: { id: string; receptionNo?: string; depNo?: string; partyName?: string; netAmount?: number };
  /** What this voucher paid, gave back or bounced. The requisition's net when left out. */
  amount?: number;
  reason?: string;
  voucherNo?: string;
  mode?: string;
  /** yyyy-MM-dd on the cheque or of the transfer. */
  instrumentDate?: string;
  /** Sent back: the step it went to. Rejected: the step that rejected it. Arrival: the step it is at. */
  stepName?: string;
  /** Step arrival: who it is waiting for. Bounced: anyone in finance to tell besides whoever received it. */
  toUserIds?: string[];
}

/** The parts of an expense request that say who raised it. */
export interface NoticeRequest {
  requestNo?: string;
  receptionNo?: string;
  generatedByUserId?: string;
}

export interface NoticeMessage {
  userIds: string[];
  event: PaymentNoticeEvent;
  audience: 'requester' | 'step' | 'finance';
  severity: 'INFO' | 'WARNING';
  title: string;
  body: string;
  link: string;
  itemId?: string;
  itemRef?: string;
  stepName?: string;
}

/** Events about money: they stand whichever requisition of the request they happened on. */
const PAYMENT_EVENTS: readonly PaymentNoticeEvent[] = ['paid', 'part-paid', 'voucher-cancelled', 'bounced'];
const BAD_NEWS: readonly PaymentNoticeEvent[] = ['sent-back', 'rejected', 'cancelled', 'voucher-cancelled', 'bounced'];

/** Not a person: requests raised by Loan, Recurring Payments and Site Fund, and unnamed old imports. */
const NOBODY = new Set(['', 'system', 'unknown']);

const text = (value: unknown) => String(value ?? '').trim();
const rupees = (value: number) =>
  `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amountOf = (notice: PaymentNotice) => Number(notice.amount ?? notice.requisition.netAmount) || 0;

/** Where a requester follows their own requests. */
export const myRequestHref = (requestNo?: string) =>
  text(requestNo) ? `/expenses/my-requests?q=${encodeURIComponent(text(requestNo))}` : '/expenses/my-requests';

/**
 * Who raised the request behind a requisition, or null when that cannot be told for certain.
 *
 * A request since received under another requisition is not this one's any more: its requester must
 * not hear that it was cancelled. Money is different — a payment is news whichever requisition it
 * was made on — so payment events fall back to the request by number alone. When several requests
 * share the number and different people raised them, nobody is told rather than the wrong person.
 */
export function requesterOf(requests: readonly NoticeRequest[], notice: PaymentNotice): string | null {
  const depNo = text(notice.requisition.depNo);
  if (!depNo) return null;
  const receptionNo = text(notice.requisition.receptionNo);
  const named = requests.filter((request) => text(request.requestNo) === depNo);
  const exact = named.filter((request) => receptionNo && text(request.receptionNo) === receptionNo);
  const free = named.filter((request) => !text(request.receptionNo));
  const pool = exact.length ? exact : free.length ? free : PAYMENT_EVENTS.includes(notice.event) ? named : [];
  const people = [...new Set(pool.map((request) => text(request.generatedByUserId)))].filter(
    (id) => !NOBODY.has(id.toLowerCase()),
  );
  return people.length === 1 ? people[0] : null;
}

const eventKey = (notice: PaymentNotice) =>
  [notice.event, notice.requisition.id, text(notice.voucherNo), text(notice.stepName)].join('|');

/** Two lines of one voucher paying the same requisition are one payment to its requester. */
export function mergeNotices(notices: readonly PaymentNotice[]): PaymentNotice[] {
  const merged = new Map<string, PaymentNotice>();
  for (const notice of notices) {
    const key = eventKey(notice);
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, { ...notice });
      continue;
    }
    if (seen.amount !== undefined || notice.amount !== undefined) {
      seen.amount = Math.round(((Number(seen.amount) || 0) + (Number(notice.amount) || 0)) * 100) / 100;
    }
    const people = [...new Set([...(seen.toUserIds ?? []), ...(notice.toUserIds ?? [])])];
    if (people.length) seen.toUserIds = people;
  }
  return [...merged.values()];
}

/** How long the same event on the same requisition counts as a repeat (a second click, a retry). */
export const REPEAT_MS = 60_000;

/** The notices not sent in the last minute. Remembers those it lets through in `sent`. */
export function dropRepeats(notices: readonly PaymentNotice[], sent: Map<string, number>, now: number): PaymentNotice[] {
  for (const [key, at] of sent) if (now - at >= REPEAT_MS) sent.delete(key);
  return notices.filter((notice) => {
    const key = eventKey(notice);
    if (sent.has(key)) return false;
    sent.set(key, now);
    return true;
  });
}

/* ── wording ─────────────────────────────────────────────────────────────── */

const withReason = (body: string, notice: PaymentNotice) => {
  const reason = text(notice.reason);
  return reason ? `${body} Reason: ${reason}` : body;
};

const voucherText = (notice: PaymentNotice) => {
  const no = text(notice.voucherNo);
  return no ? `voucher ${no}` : 'the voucher';
};

function requesterWords(notice: PaymentNotice, todayKey: string): { title: string; body: string } {
  const no = text(notice.requisition.depNo) || text(notice.requisition.receptionNo);
  const party = text(notice.requisition.partyName);
  const forParty = party ? ` for ${party}` : '';
  const step = text(notice.stepName);
  const amount = rupees(amountOf(notice));
  const mode = text(notice.mode);
  const date = text(notice.instrumentDate);
  const ahead = date > todayKey;
  const how = [mode ? `by ${mode}` : '', voucherText(notice)].filter(Boolean).join(', ');
  switch (notice.event) {
    case 'received': {
      const as = text(notice.requisition.receptionNo);
      return { title: `Request ${no} received`, body: `Daily Requisition received it${as ? ` as ${as}` : ''}: ${amount}${forParty}.` };
    }
    case 'sent-back':
      return { title: `Request ${no} sent back`, body: withReason(`It went back to ${step || 'an earlier step'}: ${amount}${forParty}.`, notice) };
    case 'rejected':
      return { title: `Request ${no} rejected`, body: withReason(`Rejected${step ? ` at ${step}` : ''}: ${amount}${forParty}.`, notice) };
    case 'cancelled':
      return { title: `Request ${no} cancelled`, body: withReason(`Finance cancelled its requisition: ${amount}${forParty}.`, notice) };
    case 'paid':
    case 'part-paid': {
      const net = Number(notice.requisition.netAmount) || 0;
      const paid = notice.event === 'part-paid' && net > 0 ? `${amount} of ${rupees(net)}` : amount;
      const when = !date ? '' : ahead ? ` It is dated ${formatDateKey(date)} and cannot be drawn before then.` : ` Dated ${formatDateKey(date)}.`;
      return {
        title: `Request ${no} ${notice.event === 'paid' ? 'paid' : 'part paid'}`,
        body: `${paid}${party ? ` to ${party}` : ''} ${how}.${when}`,
      };
    }
    case 'voucher-cancelled':
      return {
        title: `Payment of request ${no} cancelled`,
        body: withReason(`${amount}${forParty} on ${voucherText(notice)} was cancelled and is due again.`, notice),
      };
    case 'bounced':
      return {
        title: `Cheque for request ${no} bounced`,
        body: withReason(`${amount}${forParty} on ${voucherText(notice)} came back unpaid and is due again.`, notice),
      };
    default:
      return { title: `Request ${no}`, body: '' };
  }
}

const GROUP_TITLES: Record<PaymentNoticeEvent, (n: number, step: string) => string> = {
  received: (n) => `${n} of your requests received`,
  'sent-back': (n) => `${n} of your requests sent back`,
  rejected: (n) => `${n} of your requests rejected`,
  cancelled: (n) => `${n} of your requests cancelled`,
  paid: (n) => `${n} of your requests paid`,
  'part-paid': (n) => `${n} of your requests part paid`,
  'voucher-cancelled': (n) => `Payment of ${n} of your requests cancelled`,
  bounced: (n) => `Cheque for ${n} of your requests bounced`,
  'step-arrival': (n, step) => `${n} requisitions waiting${step ? ` at ${step}` : ' for you'}`,
};

/** "A, B, C and 4 more". */
const listOf = (refs: readonly string[], show = 4) => {
  const named = refs.filter(Boolean);
  return named.length <= show ? named.join(', ') : `${named.slice(0, show).join(', ')} and ${named.length - show} more`;
};

/** Everything in a group says the same reason, or none is quoted: one must not stand for the others. */
const sharedReason = (group: readonly PaymentNotice[]) => {
  const reasons = new Set(group.map((notice) => text(notice.reason)));
  return reasons.size === 1 ? [...reasons][0] : '';
};

function messageFor(
  group: readonly PaymentNotice[],
  audience: NoticeMessage['audience'],
  userIds: string[],
  todayKey: string,
): NoticeMessage {
  const [first] = group;
  const event = first.event;
  const step = text(first.stepName);
  const severity = BAD_NEWS.includes(event) ? 'WARNING' : 'INFO';
  const receptionNo = text(first.requisition.receptionNo);
  const depNo = text(first.requisition.depNo);
  const total = Math.round(group.reduce((sum, notice) => sum + amountOf(notice), 0) * 100) / 100;
  const single = group.length === 1;

  let title: string;
  let body: string;
  let link: string;
  if (audience === 'requester') {
    if (single) ({ title, body } = requesterWords(first, todayKey));
    else {
      title = GROUP_TITLES[event](group.length, step);
      const reason = sharedReason(group);
      body = `${listOf(group.map((notice) => text(notice.requisition.depNo)))}: ${rupees(total)} in all.${reason ? ` Reason: ${reason}` : ''}`;
    }
    link = myRequestHref(single ? depNo : undefined);
  } else if (audience === 'step') {
    const party = text(first.requisition.partyName);
    title = single ? `${receptionNo || 'A requisition'} is waiting${step ? ` at ${step}` : ' for you'}` : GROUP_TITLES[event](group.length, step);
    body = single
      ? `${rupees(total)}${party ? ` for ${party}` : ''}.`
      : `${listOf(group.map((notice) => text(notice.requisition.receptionNo)))}: ${rupees(total)} in all.`;
    const base = step ? `/daily-requisition/${dailyStepSlug(step)}` : '/daily-requisition';
    link = step && single && receptionNo ? `${base}?q=${encodeURIComponent(receptionNo)}` : base;
  } else {
    const party = text(first.requisition.partyName);
    title = single ? `Cheque bounced: ${receptionNo || depNo || party}` : `Cheque bounced: ${group.length} requisitions`;
    const what = single ? `${rupees(total)}${party ? ` to ${party}` : ''}` : `${rupees(total)} for ${listOf(group.map((notice) => text(notice.requisition.receptionNo)))}`;
    const reason = sharedReason(group);
    body = `${what} on ${voucherText(first)} came back unpaid and is waiting for payment again.${reason ? ` Reason: ${reason}` : ''}`;
    link = single && receptionNo ? requisitionHref(receptionNo) : '/daily-requisition/entry-sheet';
  }

  return {
    userIds,
    event,
    audience,
    severity,
    title,
    body: body.trim(),
    link,
    ...(single ? { itemId: first.requisition.id } : {}),
    ...(single && (receptionNo || depNo) ? { itemRef: audience === 'requester' ? depNo || receptionNo : receptionNo || depNo } : {}),
    ...(step ? { stepName: step } : {}),
  };
}

/* ── who is told what ────────────────────────────────────────────────────── */

export interface NoticeContext {
  /** The person whose action this was: never told of it. */
  actorId: string;
  /** Data Control's switches. */
  switches: Readonly<Record<PaymentNoticeEvent, boolean>>;
  /** The expense requests carrying the notices' DEP Nos. */
  requests: readonly NoticeRequest[];
  /** Bounced cheques: finance's people for a requisition, by its id. */
  financeOf?: ReadonlyMap<string, readonly string[]>;
  /** yyyy-MM-dd. */
  todayKey: string;
}

/**
 * The messages a set of notices comes to: one per person and kind of event, however many
 * requisitions it covers, so receiving thirty requests does not ring one phone thirty times.
 */
export function planNotices(notices: readonly PaymentNotice[], context: NoticeContext): NoticeMessage[] {
  const actor = text(context.actorId);
  const isPerson = (id: string) => Boolean(id) && id !== actor && !NOBODY.has(id.toLowerCase());
  /** `person|audience|event|step or voucher` → its notices. */
  const groups = new Map<string, { userId: string; audience: NoticeMessage['audience']; notices: PaymentNotice[] }>();
  const add = (userId: string, audience: NoticeMessage['audience'], notice: PaymentNotice) => {
    const apart = audience === 'step' ? text(notice.stepName) : audience === 'finance' ? text(notice.voucherNo) : '';
    const key = [userId, audience, notice.event, apart].join('|');
    const group = groups.get(key) ?? { userId, audience, notices: [] };
    group.notices.push(notice);
    groups.set(key, group);
  };

  for (const notice of mergeNotices(notices)) {
    if (context.switches[notice.event] === false) continue;
    if (notice.event === 'step-arrival') {
      for (const id of new Set((notice.toUserIds ?? []).map(text))) if (isPerson(id)) add(id, 'step', notice);
      continue;
    }
    const requester = requesterOf(context.requests, notice);
    if (requester && isPerson(requester)) add(requester, 'requester', notice);
    if (notice.event === 'bounced') {
      const finance = [...(notice.toUserIds ?? []), ...(context.financeOf?.get(notice.requisition.id) ?? [])].map(text);
      for (const id of new Set(finance)) if (isPerson(id) && id !== requester) add(id, 'finance', notice);
    }
  }

  // People told exactly the same thing share one message, and so one write and one push.
  const messages = new Map<string, NoticeMessage>();
  for (const group of groups.values()) {
    const message = messageFor(group.notices, group.audience, [group.userId], context.todayKey);
    const key = [message.audience, message.title, message.body, message.link].join('\u0000');
    const same = messages.get(key);
    if (same) same.userIds.push(group.userId);
    else messages.set(key, message);
  }
  return [...messages.values()];
}
