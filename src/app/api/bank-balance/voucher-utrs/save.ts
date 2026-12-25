import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { AccessDeniedError } from '@/lib/access-control-server';
import { buildAuditEventFields, newAuditEventId } from '@/lib/audit/audit-event';
import { AUDIT_LOG_COLLECTION } from '@/lib/audit/audit-types';
import type { BankPaymentVoucher } from '@/lib/bank-payments';
import { planUtrs } from '@/lib/bank-voucher';

export interface UtrActor {
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  ipAddress?: string;
  userAgent?: string;
  pagePath?: string;
}

/** Something the person can put right: shown to them as written. */
const refuse = (message: string, status = 409) => new AccessDeniedError(message, status);

/**
 * Writes UTR numbers on a voucher's lines, on the same lines' bank entries, and one activity record,
 * all or none. The voucher is re-read here, so the plan is made on what it says now; only
 * `utrNumber` differs in what is written back.
 */
export async function saveVoucherUtrs(
  db: Firestore,
  actor: UtrActor,
  voucherId: string,
  wanted: ReadonlyArray<{ lineId?: unknown; utrNumber?: unknown }>,
): Promise<{ voucherNo: string; saved: number }> {
  return db.runTransaction(async (tx) => {
    const voucherRef = db.collection('bankPayments').doc(voucherId);
    const snap = await tx.get(voucherRef);
    if (!snap.exists) throw refuse('This voucher no longer exists.', 404);
    const voucher = { id: snap.id, ...snap.data() } as BankPaymentVoucher;
    const plan = planUtrs(voucher, wanted);
    if (!plan.ok) throw refuse(plan.error, 400);

    const debits = await Promise.all(
      plan.changes.map(async (change) => {
        const entry = change.expenseId ? await tx.get(db.collection('bankExpenses').doc(change.expenseId)) : null;
        const owner = entry?.exists ? (entry.data() as { bankPaymentId?: string }).bankPaymentId : undefined;
        if (!entry?.exists || (owner && owner !== voucherId)) {
          throw refuse(`The bank entry for ${change.partyName || 'one of these payees'} is missing, so its UTR number was not saved. Nothing was changed.`);
        }
        return { ref: entry.ref, to: change.to };
      }),
    );

    debits.forEach((debit) => tx.update(debit.ref, { utrNumber: debit.to }));
    tx.update(voucherRef, { lines: plan.lines });
    const eventId = newAuditEventId();
    const said = (pick: 'from' | 'to') => plan.changes.map((change) => `${change.partyName}: ${change[pick] || 'none'}`).join('; ');
    tx.set(db.collection(AUDIT_LOG_COLLECTION).doc(eventId), {
      ...buildAuditEventFields({
        eventId,
        userId: actor.userId,
        userName: actor.userName ?? null,
        userEmail: actor.userEmail ?? null,
        module: ACTIVITY_MODULES.BANK_BALANCE,
        action: 'Update UTR Numbers',
        details: { voucherNo: voucher.voucherNo ?? '', mode: voucher.mode ?? '', changes: { utrNumber: { from: said('from'), to: said('to') } } },
        recordId: voucherId,
        recordRef: voucher.voucherNo ?? null,
        source: 'api',
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        pagePath: actor.pagePath ?? null,
      }),
      timestamp: FieldValue.serverTimestamp(),
    });
    return { voucherNo: voucher.voucherNo ?? '', saved: plan.changes.length };
  });
}
