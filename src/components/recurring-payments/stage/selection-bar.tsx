'use client';

/** Approving or handing over several approvals at once: the tick-box selection and its two dialogs. */

import { useMemo, useState } from 'react';
import { CheckCheck, UserRoundPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { BulkApproveDialog, ReassignDialog } from '../payment-action-dialogs';
import { plural, sumAmounts } from './stage-format';

const NONE: ReadonlySet<string> = new Set();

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

export function SelectionDialogs({ selection }: { selection: ApprovalSelection }) {
  const { dialog, setDialog, setIds } = selection;
  if (!dialog) return null;
  const shared = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) setDialog(null);
    },
    payments: dialog.payments,
    onDone: () => setIds(NONE),
  };
  return dialog.kind === 'approve' ? <BulkApproveDialog {...shared} /> : <ReassignDialog {...shared} target="step" />;
}
