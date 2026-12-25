'use client';

/**
 * Tells people what happened to a payment: the requester when their request is received, sent back,
 * rejected, cancelled, paid, part paid or its cheque bounces; a step's people when one arrives; and
 * finance when a cheque bounces.
 *
 * Call it AFTER the save has committed and do not await it: `void sendPaymentNotices([...], actor)`.
 * It never throws, so a notice that cannot be sent never makes a saved payment look failed.
 *
 * The wording, the recipients and the links are in payment-notices-core.ts (tested). Each event has
 * its own switch in Daily Requisition › Settings › Data Control. When those switches cannot be read
 * nothing is sent: a notice somebody switched off is worse than one missed.
 */

import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { ACTIVITY_MODULES } from './activity-modules';
import { DAILY_REQUISITION_SETTINGS_PATH, resolveDataControl, todayLocal } from './daily-requisition-settings';
import { db } from './firebase';
import { dispatchNotification } from './notifications';
import { refreshExpensePayments } from './recurring-payments-expense-client';
import { dropRepeats, mergeNotices, planNotices, type NoticeMessage, type NoticeRequest, type PaymentNotice } from './payment-notices-core';

export type { PaymentNotice, PaymentNoticeEvent } from './payment-notices-core';

/** Firestore's limit on the values of an `in` filter. */
const IN_LIMIT = 30;

/** What has gone out from this tab in the last minute, so a second click or a retry says nothing twice. */
const sent = new Map<string, number>();

const MODULE_OF: Record<NoticeMessage['audience'], string> = {
  requester: ACTIVITY_MODULES.EXPENSES,
  step: ACTIVITY_MODULES.DAILY_REQUISITION,
  finance: ACTIVITY_MODULES.DAILY_REQUISITION,
};

/** The expense requests the notices' requisitions were raised from. Every signed-in user may read them. */
async function requestsFor(notices: readonly PaymentNotice[]): Promise<NoticeRequest[]> {
  const depNos = [
    ...new Set(
      notices
        .filter((notice) => notice.event !== 'step-arrival')
        .flatMap((notice) => [notice.requisition.depNo ?? '', (notice.requisition.depNo ?? '').trim()])
        .filter((depNo) => depNo.trim()),
    ),
  ];
  const chunks: string[][] = [];
  for (let at = 0; at < depNos.length; at += IN_LIMIT) chunks.push(depNos.slice(at, at + IN_LIMIT));
  const snaps = await Promise.all(
    chunks.map((chunk) => getDocs(query(collection(db, 'expenseRequests'), where('requestNo', 'in', chunk)))),
  );
  return snaps.flatMap((snap) => snap.docs.map((entry) => entry.data() as NoticeRequest));
}

/**
 * Finance's people for a bounced cheque: whoever received the requisition at Finance. When it does
 * not say, those the workflow names on receiving and on GST & TDS. Someone reversing a voucher may
 * read by id the requisitions it paid.
 */
async function financeFor(notices: readonly PaymentNotice[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(notices.filter((notice) => notice.event === 'bounced').map((notice) => notice.requisition.id).filter(Boolean))];
  const people = new Map<string, string[]>();
  if (!ids.length) return people;
  const snaps = await Promise.all(ids.map((id) => getDoc(doc(db, 'dailyRequisitions', id)).catch(() => null)));
  let named: string[] | null = null;
  for (const [index, snap] of snaps.entries()) {
    const receivedBy = snap?.exists() ? String(snap.data().receivedById ?? '').trim() : '';
    if (receivedBy) {
      people.set(ids[index], [receivedBy]);
      continue;
    }
    if (named === null) {
      const workflow = await getDoc(doc(db, 'workflows', 'daily-requisition-workflow')).catch(() => null);
      const stages = (workflow?.exists() ? workflow.data().stageMembers : null) as Record<string, unknown> | null | undefined;
      named = [stages?.receiving, stages?.gst].flatMap((list) => (Array.isArray(list) ? list.map(String) : []));
    }
    people.set(ids[index], named);
  }
  return people;
}

/** See the file's note: call after the save has committed, without awaiting it. Never throws. */
export async function sendPaymentNotices(notices: PaymentNotice[], actor: { id: string; name: string }): Promise<void> {
  try {
    if (!notices.length) return;
    // A recurring bill paid through this request shows the change at once, whatever notices are on.
    void refreshExpensePayments({ requestNos: [...new Set(notices.map((notice) => (notice.requisition.depNo ?? '').trim()).filter(Boolean))] });
    // Merged first: two lines of one voucher on one requisition are one payment, not a repeat of it.
    const fresh = dropRepeats(mergeNotices(notices), sent, Date.now());
    if (!fresh.length) return;

    const { collection: folder, doc: name } = DAILY_REQUISITION_SETTINGS_PATH;
    const settings = await getDoc(doc(db, folder, name));
    const switches = resolveDataControl(settings.exists() ? settings.data().data : null).notices;
    const wanted = fresh.filter((notice) => switches[notice.event]);
    if (!wanted.length) return;

    const [requests, financeOf] = await Promise.all([requestsFor(wanted), financeFor(wanted)]);
    const messages = planNotices(wanted, { actorId: actor.id, switches, requests, financeOf, todayKey: todayLocal() });
    const by = (actor.name || '').trim();
    for (const message of messages) {
      await dispatchNotification(
        { userIds: message.userIds },
        {
          type: message.event === 'step-arrival' ? 'approval_required' : 'payment_progress',
          title: message.title,
          body: by ? `${message.body} (${by})` : message.body,
          module: MODULE_OF[message.audience],
          severity: message.severity,
          link: message.link,
          ...(message.itemId ? { itemId: message.itemId } : {}),
          ...(message.itemRef ? { itemRef: message.itemRef } : {}),
          ...(message.stepName ? { stepName: message.stepName } : {}),
        },
      );
    }
  } catch (error) {
    console.warn('[payment-notices] Could not send the payment notices:', error);
  }
}
