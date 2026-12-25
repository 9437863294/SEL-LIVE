'use client';

/**
 * Several bills to Expenses at once, each with its own department, project and heads. What lacks
 * something, or may already be there, is named and left out; afterwards every bill shows its request
 * number or the reason it did not go.
 */

import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { FormDialog } from '@/components/shared/form-dialog';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { expenseDetailsOf, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { sendPaymentsToExpenses, type SendOutcome } from '@/lib/recurring-payments-expense-client';
import { useRpSettings } from '../use-rp-data';
import { loadMasters, loadRequestLists, useBillSteps } from './expense-data';
import { bulkBlockOf, countOf, rupees } from './expense-rows';

/** Few enough that a slow connection still answers in time, and that the progress moves. */
const AT_ONCE = 5;

export function SendManyForm({ payments, onOpenChange, onDone }: { payments: PaymentObligation[]; onOpenChange: (open: boolean) => void; onDone: (outcomes: SendOutcome[]) => void }) {
  const { settings, loading: settingsLoading } = useRpSettings();
  const { steps, loading: stepsLoading } = useBillSteps();
  const [loaded, setLoaded] = useState<{ masters: Map<string, RecurringPaymentMaster>; departments: Map<string, string> } | null>(null);
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, SendOutcome>>(new Map());
  const [phase, setPhase] = useState<'review' | 'sending' | 'sent'>('review');

  useEffect(() => {
    let stopped = false;
    void Promise.all([loadMasters(payments), loadRequestLists().catch(() => null)]).then(([masters, lists]) => {
      if (!stopped) setLoaded({ masters, departments: new Map((lists?.departments ?? []).map((item) => [item.id, item.name])) });
    });
    return () => {
      stopped = true;
    };
  }, [payments]);

  const loading = !loaded || settingsLoading || stepsLoading;
  const rows = loading
    ? []
    : payments.map((payment) => {
        const { details, missing } = expenseDetailsOf(payment, loaded.masters.get(payment.masterId), settings.expense);
        const lacks = bulkBlockOf(payment, steps) ?? (missing.length ? `Not known: ${missing.join(', ')}. Send it on its own to fill this in.` : null);
        return { payment, details, lacks, department: loaded.departments.get(details.departmentId) ?? '' };
      });
  const ready = rows.filter((row) => !row.lacks);
  const total = ready.reduce((sum, row) => sum + row.details.amount, 0);
  const sent = [...outcomes.values()].filter((outcome) => outcome.ok).length;
  const refused = outcomes.size - sent;

  async function send() {
    setPhase('sending');
    const results = new Map<string, SendOutcome>();
    for (let at = 0; at < ready.length; at += AT_ONCE) {
      const batch = ready.slice(at, at + AT_ONCE).map((row) => row.payment);
      try {
        for (const outcome of await sendPaymentsToExpenses(batch.map((payment) => payment.id))) results.set(outcome.paymentId, outcome);
      } catch (error) {
        // The rest would fail the same way. Sending them again later is safe: one that did go is not raised twice.
        const reason = error instanceof Error ? error.message : 'Expenses could not be reached.';
        for (const { payment } of ready.slice(at)) results.set(payment.id, { ok: false, paymentId: payment.id, title: payment.title, reason });
        setOutcomes(new Map(results));
        break;
      }
      setOutcomes(new Map(results));
    }
    setPhase('sent');
  }

  // Told once the results have been read: a caller that closes the dialog on `onDone` would hide them.
  const changeOpen = (open: boolean) => {
    if (open || phase === 'sending') return;
    onOpenChange(false);
    if (phase === 'sent') onDone([...outcomes.values()]);
  };

  return (
    <FormDialog
      open
      onOpenChange={changeOpen}
      size="xl"
      title={phase === 'sent' ? `${countOf(sent)} sent to Expenses` : `Send ${countOf(payments.length)} to Expenses`}
      submitting={phase === 'sending'}
      submitDisabled={loading || !ready.length}
      submitLabel={ready.length === 1 ? 'Send 1 payment' : `Send ${ready.length} payments`}
      onSubmit={phase === 'sent' ? undefined : send}
      footer={phase === 'sent' ? <DialogClose asChild><Button type="button">Close</Button></DialogClose> : undefined}
    >
      {loading ? (
        <p className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Checking what each request will say
        </p>
      ) : (
        <>
          <p className="text-sm" role="status">
            {phase === 'review'
              ? `${countOf(ready.length)} ready, ${rupees(total)}.${rows.length > ready.length ? ` ${countOf(rows.length - ready.length)} left out.` : ''}`
              : phase === 'sending'
                ? `Sending: ${outcomes.size} of ${ready.length} done.`
                : refused ? `${countOf(refused)} did not go. Each stays under To send with its reason.` : 'Each one is followed from here until it is paid.'}
          </p>
          <div className="overflow-hidden rounded-lg border">
            <Table className="min-w-[50rem]" containerClassName="max-h-[50vh]" stickyHeader>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Head of account</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-[30%]">{phase === 'review' ? 'Ready' : 'Result'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ payment, details, lacks, department }) => (
                  <TableRow key={payment.id}>
                    <TableCell className="max-w-[13rem]"><span className="line-clamp-2 font-medium" title={payment.title}>{payment.title}</span></TableCell>
                    <TableCell className="max-w-[9rem] truncate" title={details.partyName}>{details.partyName || '—'}</TableCell>
                    <TableCell className="max-w-[8rem] truncate" title={department}>{department || '—'}</TableCell>
                    <TableCell className="max-w-[8rem] truncate" title={details.headOfAccount}>{details.headOfAccount || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{rupees(details.amount)}</TableCell>
                    <TableCell className="min-w-[14rem] whitespace-normal"><Result lacks={lacks} outcome={outcomes.get(payment.id)} sending={phase === 'sending'} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </FormDialog>
  );
}

function Result({ lacks, outcome, sending }: { lacks: string | null; outcome: SendOutcome | undefined; sending: boolean }) {
  const problem = outcome && !outcome.ok ? outcome.reason : lacks;
  if (problem) {
    return (
      <span className="flex items-start gap-1.5 text-xs text-amber-800">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="[overflow-wrap:anywhere]">{problem}</span>
      </span>
    );
  }
  if (sending && !outcome) return <span className="text-xs text-muted-foreground">Waiting</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-emerald-700">
      <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
      {outcome?.ok ? <span className="font-medium">{outcome.requestNo}</span> : 'Yes'}
    </span>
  );
}
