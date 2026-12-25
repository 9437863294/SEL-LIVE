'use client';

/**
 * The payment's side of Expenses: what to do when it is waiting to be sent or came back, what was
 * paid against the bill when the two differ, and what the request says.
 */

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, Link2, Pencil, Send, SendHorizontal, Unlink, XCircle } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { currency, obligationAmountOf, type PaymentObligation, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { isBillCorrectable, millisOf, paymentPlaceOf } from '@/lib/recurring-payments-action-rules';
import { unlinkPaymentRequest } from '@/lib/recurring-payments-expense-client';
import { cn } from '@/lib/utils';
import { useMaySend } from '../expenses/expense-data';
import { canUnlink, earlierRequestNo, sendStateOf } from '../expenses/expense-rows';
import { LinkRequestDialog, SendToExpensesDialog } from '../expenses/send-dialogs';
import { RpPanel } from '../rp-ui';
import { RecordNo, useExpenseLinks } from './expense-links';
import { Facts } from './payment-facts';
import { dateTime } from './format';

const TONES = {
  plain: 'bg-card',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  danger: 'border-rose-200 bg-rose-50 text-rose-900',
};

/** What stands in the way, in one place, with the buttons that deal with it. */
function Notice({ tone, title, children, actions }: { tone: keyof typeof TONES; title: string; children: ReactNode; actions?: ReactNode }) {
  const Icon = tone === 'plain' ? SendHorizontal : tone === 'danger' ? XCircle : AlertTriangle;
  return (
    <section aria-label={title} className={cn('flex flex-col gap-3 rounded-xl border p-4 text-sm shadow-sm md:flex-row md:items-center md:justify-between', TONES[tone])}>
      <div className="flex min-w-0 items-start gap-3">
        <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', tone === 'plain' && 'text-primary')} aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h2 className="font-semibold">{title}</h2>
          {children}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 max-sm:[&>*]:flex-1">{actions}</div>}
    </section>
  );
}

/** Waiting to be sent, cancelled there, or paid with a difference. Nothing in every other case. */
export function ExpenseNotice({ payment, workflow, autoSend }: { payment: PaymentObligation; workflow: RecurringWorkflowStep[]; autoSend: boolean }) {
  const { can } = useAuthorization();
  const maySend = useMaySend();
  const [dialog, setDialog] = useState<'send' | 'link' | null>(null);
  const place = paymentPlaceOf(payment, workflow);
  const close = (open: boolean) => { if (!open) setDialog(null); };
  let notice: ReactNode = null;

  if (place === 'to-send') {
    const { state, note } = sendStateOf(payment, workflow, autoSend);
    // Another request carries this bill already: sending would raise a second one for it.
    const linkFirst = Boolean(earlierRequestNo(payment) || payment.expense?.duplicateOf);
    const title = state === 'ready' ? 'Ready to send to Expenses' : state === 'held' ? 'Not sent to Expenses yet' : 'Check Expenses before sending';
    const send = <Button key="send" type="button" variant={linkFirst ? 'outline' : 'default'} onClick={() => setDialog('send')}><Send className="mr-2 h-4 w-4" aria-hidden="true" />Send to Expenses</Button>;
    const link = <Button key="link" type="button" variant={linkFirst ? 'default' : 'outline'} onClick={() => setDialog('link')}><Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Link a request</Button>;
    notice = (
      <Notice tone={state === 'ready' ? 'plain' : 'warning'} title={title} actions={maySend ? (linkFirst ? [link, send] : [send, link]) : undefined}>
        <p>{note}</p>
        {!maySend && <p>Your role does not allow sending it.</p>}
      </Notice>
    );
  } else if (place === 'cancelled') {
    const link = payment.expense;
    // No reception number: the request itself is gone from Expenses, so sending raises a new one.
    const isGone = !link?.receptionNo;
    const mayCorrect = isBillCorrectable(payment) && (maySend || can('Edit', 'Recurring Payments.Payments'));
    notice = (
      <Notice
        tone="danger"
        title={isGone ? 'Its expense request is gone' : 'Cancelled in Daily Requisition'}
        actions={(maySend || mayCorrect) && (
          <>
            {maySend && <Button type="button" onClick={() => setDialog('send')}><Send className="mr-2 h-4 w-4" aria-hidden="true" />Send again</Button>}
            {mayCorrect && <Button asChild variant="outline"><Link href={`/recurring-payments/payments/${payment.id}/edit`}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Correct the bill</Link></Button>}
            {maySend && isGone && <Button type="button" variant="outline" onClick={() => setDialog('link')}><Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Link a request</Button>}
          </>
        )}
      >
        <p>{isGone ? link?.problem : `Request ${link?.requestNo}, reception ${link?.receptionNo}, was cancelled or rejected there.`} Nothing is paid until somebody acts here.</p>
        <p>If the bill was wrong, correct it and send it again{isGone ? '' : ' on the same request'}. If it should not be paid, cancel the payment; if it needs approving afresh, reopen it. Both are under Actions.</p>
      </Notice>
    );
  } else if (place === 'paid' && payment.expense?.difference) {
    const { difference } = payment.expense;
    const bill = obligationAmountOf(payment);
    notice = (
      <Notice tone="warning" title={`Paid ${currency(Math.abs(difference))} ${difference > 0 ? 'less' : 'more'} than the bill`}>
        <p>The bill is {currency(bill)}. What was paid, with TDS and deductions, comes to {currency(bill - difference)}.</p>
      </Notice>
    );
  }

  return (
    <>
      {notice}
      {/* Mounted whatever the payment turns into: it moves on while the dialog is still saying so. */}
      {maySend && (
        <>
          <SendToExpensesDialog open={dialog === 'send'} onOpenChange={close} payments={[payment]} />
          <LinkRequestDialog open={dialog === 'link'} onOpenChange={close} payment={payment} />
        </>
      )}
    </>
  );
}

/** The request the payment goes by, and what Daily Requisition made of it. Read only: both belong there. */
export function ExpenseRequestPanel({ payment }: { payment: PaymentObligation }) {
  const maySend = useMaySend();
  const links = useExpenseLinks();
  const { toast } = useToast();
  const [unlinking, setUnlinking] = useState(false);
  const link = payment.expense;
  if (!link?.requestNo || link.state === 'to-send') return null;
  const isChecked = Boolean(link.receptionNo) && link.state === 'sent';
  const money = (value: number | undefined) => (isChecked ? currency(Number(value) || 0) : 'Not received yet');

  async function unlink() {
    const refused = (reason: string) => { toast({ title: 'The request was not unlinked', description: reason, variant: 'destructive' }); };
    try {
      const outcome = await unlinkPaymentRequest(payment.id);
      if (outcome.ok) toast({ title: `Request ${link?.requestNo} is no longer followed here` });
      else refused(outcome.reason);
    } catch (error) {
      refused(error instanceof Error ? error.message : 'Try again.');
    }
  }

  return (
    <RpPanel
      title="Expense request"
      icon={Send}
      info="Written by Expenses, Daily Requisition and Bank Balance, and kept up to date from there. Net to pay is the bill after Daily Requisition's GST and TDS check."
      aside={maySend && canUnlink(payment) ? <Button type="button" size="sm" variant="ghost" onClick={() => setUnlinking(true)}><Unlink className="mr-2 h-4 w-4" aria-hidden="true" />Unlink</Button> : undefined}
    >
      <Facts
        columns={2}
        items={[
          ['Request no.', <RecordNo key="request" href={links.request(link.requestNo)}>{link.requestNo}</RecordNo>],
          ['Reception no.', link.receptionNo ? <RecordNo key="reception" href={links.requisition(link.receptionNo)}>{link.receptionNo}</RecordNo> : 'Not received yet'],
          [link.linkedByHand ? 'Raised in Expenses by' : 'Raised by', link.raisedByName],
          ['Raised on', link.raisedAt ? dateTime(link.raisedAt) : ''],
          ['Department', link.departmentName],
          ['Where it is', <StatusBadge key="label" tone={link.state === 'cancelled' ? 'danger' : link.open ? 'progress' : 'success'} className="whitespace-normal">{link.label || 'With Expenses'}</StatusBadge>],
          ['Head of account', link.headOfAccount],
          ['Sub-head of account', link.subHeadOfAccount],
          link.state === 'cancelled' ? null : ['Net to pay', money(link.net)],
          link.state === 'cancelled' ? null : ['Paid', money(link.paid)],
          link.state === 'cancelled' || !link.open ? null : ['Still to pay', money(link.balance)],
          Number(link.priorPaid) > 0 ? ['Paid by hand before', currency(Number(link.priorPaid))] : null,
          millisOf(link.stageSince) && link.open ? ['There since', dateTime(link.stageSince)] : null,
        ]}
      />
      <ConfirmDialog
        open={unlinking}
        onOpenChange={setUnlinking}
        title={`Unlink request ${link.requestNo}?`}
        description="The payment stops following it and waits to be sent again. The request itself stays in Expenses."
        confirmLabel="Unlink"
        onConfirm={unlink}
      />
    </RpPanel>
  );
}
