'use client';

/** Approving or handing over several approvals at once: the tick-box selection and its two dialogs. */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCheck, UserRoundPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import type { RpBulkResult } from '@/lib/recurring-payments-actions';
import { BulkApproveDialog, ReassignDialog } from '../payment-action-dialogs';
import { EXPENSE_REQUESTS_HREF } from './expense-hand-off';
import { plural, sumAmounts } from './stage-format';

const NONE: ReadonlySet<string> = new Set();
/** Named in full; the rest are counted. */
const NOTES_SHOWN = 5;

/**
 * `rows` are the approvals that may be picked. The selection is read against them on every render,
 * so a payment that has left the queue, or been filtered away, is never acted on unseen.
 */
export function useApprovalSelection(rows: PaymentObligation[], enabled = true) {
  const { can } = useAuthorization();
  const canBulkApprove = enabled && can('Bulk Approve', 'Recurring Payments.Approvals');
  const canDelegate = enabled && can('Delegate', 'Recurring Payments.Approvals');
  const [ids, setIds] = useState<ReadonlySet<string>>(NONE);
  const [dialog, setDialog] = useState<{ kind: 'approve' | 'delegate'; payments: PaymentObligation[] } | null>(null);
  const [notes, setNotes] = useState<NonNullable<RpBulkResult['notes']>>([]);
  const picked = useMemo(() => rows.filter((payment) => ids.has(payment.id)), [ids, rows]);
  return {
    ids,
    setIds,
    picked,
    canBulkApprove,
    canDelegate,
    selectable: canBulkApprove || canDelegate,
    dialog,
    setDialog,
    /** Approved, with something still to see to; kept until dismissed or the next approval. */
    notes,
    setNotes,
    canOpenRequests: can('View', 'Recurring Payments.Payments'),
    delegate: (payment: PaymentObligation) => setDialog({ kind: 'delegate', payments: [payment] }),
  };
}

export type ApprovalSelection = ReturnType<typeof useApprovalSelection>;

export function SelectionBar({ selection }: { selection: ApprovalSelection }) {
  const { picked, canBulkApprove, canDelegate, setDialog, setIds } = selection;
  if (!picked.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-3 py-2" role="status">
      <p className="mr-auto text-sm">
        <span className="font-semibold">{plural(picked.length, 'payment')} selected</span>
        <span className="text-muted-foreground"> · {currency(sumAmounts(picked))}</span>
      </p>
      <Button type="button" size="sm" variant="ghost" onClick={() => setIds(NONE)}>Clear</Button>
      {canDelegate && (
        <Button type="button" size="sm" variant="outline" onClick={() => setDialog({ kind: 'delegate', payments: picked })}>
          <UserRoundPlus className="mr-2 h-4 w-4" aria-hidden="true" />
          Delegate
        </Button>
      )}
      {canBulkApprove && (
        <Button type="button" size="sm" onClick={() => setDialog({ kind: 'approve', payments: picked })}>
          <CheckCheck className="mr-2 h-4 w-4" aria-hidden="true" />
          Approve {picked.length}
        </Button>
      )}
    </div>
  );
}

/**
 * What was approved but could not be sent to Expenses. On the page, not only in the message that
 * follows the approval: that one goes away, and these payments have left the list.
 */
export function SelectionNotes({ selection }: { selection: ApprovalSelection }) {
  const { notes, setNotes, canOpenRequests } = selection;
  if (!notes.length) return null;
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{plural(notes.length, 'payment')} approved, but not yet sent to Expenses</p>
        <ul className="space-y-0.5 text-xs">
          {notes.slice(0, NOTES_SHOWN).map((note) => <li key={note.id} className="break-words"><span className="font-medium">{note.title}:</span> {note.reason}</li>)}
          {notes.length > NOTES_SHOWN && <li>and {notes.length - NOTES_SHOWN} more</li>}
        </ul>
        {canOpenRequests && <Link href={EXPENSE_REQUESTS_HREF} className="inline-block text-xs font-medium underline underline-offset-2">Open Expense Requests</Link>}
      </div>
      <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label="Dismiss" onClick={() => setNotes([])}>
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function SelectionDialogs({ selection }: { selection: ApprovalSelection }) {
  const { dialog, setDialog, setIds, setNotes } = selection;
  if (!dialog) return null;
  const shared = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) setDialog(null);
    },
    payments: dialog.payments,
    onDone: (result: RpBulkResult) => {
      setIds(NONE);
      if (dialog.kind === 'approve') setNotes(result.notes ?? []);
    },
  };
  return dialog.kind === 'approve' ? <BulkApproveDialog {...shared} /> : <ReassignDialog {...shared} target="step" />;
}
