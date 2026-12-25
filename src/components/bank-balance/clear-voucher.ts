'use client';

import { doc, runTransaction } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { format } from 'date-fns';
import type { BankPaymentVoucher } from '@/lib/bank-payments';
import { clearProblem } from '@/lib/bank-voucher';

/**
 * Marks one voucher cleared on the day the bank paid it, and stamps that day on each of its bank
 * entries, in one transaction that re-reads the voucher first. The balance does not move: it moved
 * on the instrument's own date. Throws, with the reason, when it can no longer be cleared.
 */
export async function clearVoucher(
  voucherId: string,
  clearedOn: string,
  by: { id?: string; name?: string } | null | undefined,
): Promise<{ voucherNo: string; missing: number }> {
  const today = format(new Date(), 'yyyy-MM-dd');
  return runTransaction(db, async (tx) => {
    const ref = doc(db, 'bankPayments', voucherId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('This voucher no longer exists.');
    const current = { id: snap.id, ...snap.data() } as BankPaymentVoucher;
    const problem = clearProblem(current, clearedOn, today);
    if (problem) throw new Error(`${current.voucherNo} was not cleared: ${problem}.`);

    // Every read before any write.
    const entries = await Promise.all((current.lines || []).filter((line) => line.expenseId).map((line) => tx.get(doc(db, 'bankExpenses', line.expenseId))));
    entries.forEach((entry) => {
      if (entry.exists()) tx.update(entry.ref, { clearedDate: clearedOn });
    });
    tx.update(ref, { status: 'Cleared', clearedDate: clearedOn, clearedById: by?.id || '', clearedByName: by?.name || '' });
    return { voucherNo: current.voucherNo, missing: entries.filter((entry) => !entry.exists()).length };
  });
}
