'use client';

/**
 * "This bill is already on another request": the look-up New Request and Edit make before saving,
 * and what they say when it finds one. The rule is src/lib/expenses-duplicate-bill.ts; whether it
 * asks or refuses is Expenses › Settings › Data Control.
 */

import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { formatExpenseTimestamp } from '@/components/expenses/expense-details-dialog';
import { formatInr } from '@/lib/bank-balance-ledger';
import { db } from '@/lib/firebase';
import { findDuplicateBills, type BilledRequest, type DuplicateBill } from '@/lib/expenses-duplicate-bill';
import type { DuplicateBillCheck } from '@/lib/expenses-settings';
import type { ExpenseRequest } from '@/lib/types';

export interface BillDraft {
  /** The request being edited, which is not its own duplicate. */
  id?: string;
  partyName: string;
  invoiceNo: string;
  gstNo: string;
}

/**
 * The newest request already carrying this bill, or null. `known` is what the page loaded; the bill
 * is also asked for now, so one raised since the page opened is found when its number is spelled the
 * same way. A look-up that fails leaves the check to what was loaded.
 */
export async function findRaisedBill(
  draft: BillDraft,
  known: readonly BilledRequest[],
  isCancelled: (requestNo: string) => boolean,
): Promise<DuplicateBill<BilledRequest> | null> {
  const invoiceNo = draft.invoiceNo.trim();
  if (!invoiceNo) return null;
  const byId = new Map(known.map(request => [request.id ?? request.requestNo ?? '', request]));
  try {
    const spellings = [...new Set([invoiceNo, invoiceNo.toUpperCase(), invoiceNo.toLowerCase()])];
    const snap = await getDocs(query(collection(db, 'expenseRequests'), where('statutory.invoiceNo', 'in', spellings)));
    snap.docs.forEach(entry => byId.set(entry.id, { ...(entry.data() as ExpenseRequest), id: entry.id }));
  } catch (error) {
    console.warn('Could not look the invoice number up again; checking against the requests already loaded:', error);
  }
  return findDuplicateBills([...byId.values()], draft, request => isCancelled((request.requestNo ?? '').trim()))[0] ?? null;
}

export function DuplicateBillDialog({
  match,
  check,
  onClose,
  onSaveAnyway,
}: {
  match: DuplicateBill<BilledRequest> | null;
  check: DuplicateBillCheck;
  onClose: () => void;
  onSaveAnyway: () => void;
}) {
  const request = match?.request;
  const stopped = check === 'stop';
  return (
    <AlertDialog open={!!match} onOpenChange={open => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>This bill is already on {request?.requestNo || 'another request'}</AlertDialogTitle>
          <AlertDialogDescription>
            Invoice {request?.statutory?.invoiceNo} from {request?.partyName || 'the same supplier'}
            {match?.sameBy === 'gstin' ? ' (same GSTIN)' : ''} was raised for {formatInr(Number(request?.amount) || 0)}
            {request?.createdAt ? ` on ${formatExpenseTimestamp(request.createdAt)}` : ''}.{' '}
            {stopped
              ? 'A second request on one bill is not allowed. Check the invoice number.'
              : 'Saving this one as well could pay the bill twice.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          {!stopped && <AlertDialogAction onClick={onSaveAnyway}>Save anyway</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
