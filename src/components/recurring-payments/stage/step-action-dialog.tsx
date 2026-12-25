'use client';

/**
 * Working one payment at a step: on the left what is being decided, on the right the form for the
 * action. One column on a phone, with the form straight after the key facts.
 */

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  currency,
  obligationAmountOf,
  outstandingAmountOf,
  type PaymentObligation,
  type RecurringPaymentSettings,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { PaymentEApprovalCard } from '../e-approval-link-card';
import { EXPENSE_REQUESTS_HREF, ExpenseHandOffNote } from './expense-hand-off';
import { DESTRUCTIVE_ACTIONS, previewStepAction, type StepProblem } from './step-action';
import { StepActionFields, type ChecklistItem, type StepFields } from './step-action-fields';
import { useEarlierBills, type EarlierBills } from './stage-data';
import { approvalLevelOf, formatMoment, money, signedPercent, timingOf, varianceText, whereNow } from './stage-format';

/* ── what is being decided ──────────────────────────────────────────────────────────────────── */

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function KeyFacts({ payment, today }: { payment: PaymentObligation; today: string }) {
  const timing = timingOf(payment, today);
  const settled = Number(payment.settledAmount || payment.paidAmount || 0);
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border p-3 sm:grid-cols-3">
        <Fact label="Vendor">{payment.vendorName || 'Not recorded'}</Fact>
        <Fact label="Billing period">{payment.billingPeriodStart ? `${formatDay(payment.billingPeriodStart)} to ${formatDay(payment.billingPeriodEnd)}` : 'Not recorded'}</Fact>
        <Fact label="Due">{formatDay(payment.dueDate)}</Fact>
        <Fact label="Expected">{money(Number(payment.expectedAmount || 0))}</Fact>
        <Fact label="Bill">{payment.billAmount ? money(payment.billAmount) : 'Not received'}</Fact>
        <Fact label="Still owed">{money(outstandingAmountOf(payment))}</Fact>
        <Fact label="Bill number">{payment.billNumber || 'Not recorded'}</Fact>
        <Fact label="Bill received">{payment.billReceivedDate ? formatDay(payment.billReceivedDate) : 'Not recorded'}</Fact>
        {payment.billDate && <Fact label="Bill date">{formatDay(payment.billDate)}</Fact>}
        {Number(payment.taxAmount) > 0 && <Fact label="GST in the bill">{money(Number(payment.taxAmount))}</Fact>}
        {settled > 0 && <Fact label="Settled so far">{money(settled)}</Fact>}
        <Fact label="Category">{payment.category || 'Not recorded'}</Fact>
        {payment.projectName && <Fact label="Project">{payment.projectName}</Fact>}
        {payment.accountNumber && <Fact label="Account number">{payment.accountNumber}</Fact>}
        {(payment.approvalLevels?.length ?? 0) > 1 && <Fact label="Approval level">{approvalLevelOf(payment).text}</Fact>}
        {timing && <Fact label="Timing"><StatusBadge tone={timing.tone}>{timing.text}</StatusBadge></Fact>}
      </dl>
      {payment.expense?.state === 'cancelled' && payment.expense.requestNo && (
        <div className="flex gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p><span className="font-semibold">Came back from Expenses, request {payment.expense.requestNo}: </span>{payment.expense.problem ?? 'It was cancelled.'} After the last step it can be sent again.</p>
        </div>
      )}
      {payment.varianceWarning && (
        <div className="flex gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold">The bill needs a second look: </span>
            {varianceText(payment) ?? 'differs'} against {currency(payment.varianceBaseline || payment.expectedAmount)}
            {payment.amountLimitExceeded && payment.maximumAmount ? `, and above the ${currency(payment.maximumAmount)} limit on the master` : ''}. Verifying or approving it needs a comment.
          </p>
        </div>
      )}
    </div>
  );
}

const isLink = (reference: string) => /^https?:\/\//i.test(reference);

function Background({ payment, earlier }: { payment: PaymentObligation; earlier: EarlierBills }) {
  const amount = obligationAmountOf(payment);
  const documents = [...(payment.documentReferences || [])].reverse();
  const history = [...(payment.workflowHistory || [])].reverse();
  return (
    <div className="space-y-4">
      <PaymentEApprovalCard payment={payment} compact />
      {payment.masterId && (
        <Block title="Last three bills">
          {!earlier.bills ? (
            <p className="text-sm text-muted-foreground">{earlier.loading ? 'Loading earlier bills…' : 'Earlier bills could not be read.'}</p>
          ) : earlier.bills.length ? (
            <ul className="divide-y rounded-lg border text-sm">
              {earlier.bills.slice(0, 3).map((bill) => {
                const last = Number(bill.billAmount);
                return (
                  <li key={bill.id} className="grid grid-cols-[1fr_auto_6.5rem] items-baseline gap-3 px-3 py-2 tabular-nums">
                    <span className="text-muted-foreground">Due {formatDay(bill.dueDate)}</span>
                    <span className="font-medium">{money(last)}</span>
                    <span className="text-right text-xs text-muted-foreground" title="This payment against that bill">{Math.abs(amount - last) < 0.01 ? 'Same' : `${signedPercent(((amount - last) / last) * 100)} now`}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No earlier bill for this payment.</p>
          )}
        </Block>
      )}
      <Block title="Documents">
        {documents.length ? (
          <ul className="divide-y rounded-lg border text-sm">
            {documents.map((item, index) => (
              <li key={`${item.reference}-${index}`} className="flex items-center gap-2.5 px-3 py-2">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate" title={isLink(item.reference) ? undefined : item.reference}>
                  {item.category || item.action}
                  {!isLink(item.reference) && `: ${item.reference}`}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatMoment(item.addedAt)}</span>
                {isLink(item.reference) && (
                  <a href={item.reference} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline">
                    Open <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="sr-only">{item.category || item.action} in a new tab</span>
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No document has been added.</p>
        )}
      </Block>
      <Block title="Earlier steps">
        {history.length ? (
          <ol className="divide-y rounded-lg border text-sm">
            {history.map((item, index) => (
              <li key={index} className="px-3 py-2">
                <p><span className="font-medium">{item.action}</span> <span className="text-muted-foreground">at {item.stepName}</span></p>
                {item.comment && <p className="mt-0.5 whitespace-pre-line break-words">{item.comment}</p>}
                <p className="mt-0.5 text-xs text-muted-foreground">{item.userName}, {formatMoment(item.timestamp)}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has been done on this payment yet.</p>
        )}
      </Block>
    </div>
  );
}

/* ── the dialog ─────────────────────────────────────────────────────────────────────────────── */

export function StepActionDialog({
  payment,
  stage,
  workflow,
  action,
  canAct,
  canOpenPayment,
  userId,
  today,
  settings,
  fields,
  checklist,
  payments,
  moduleWide,
  working,
  problem,
  onAction,
  onClose,
  onSubmit,
}: {
  payment: PaymentObligation;
  stage: RecurringWorkflowStep;
  workflow: RecurringWorkflowStep[];
  action: string | null;
  /** The payment waits for this person at this step; otherwise the dialog only shows it. */
  canAct: boolean;
  canOpenPayment: boolean;
  userId: string;
  today: string;
  settings: RecurringPaymentSettings;
  fields: StepFields;
  checklist: ChecklistItem[];
  payments: PaymentObligation[];
  moduleWide: boolean;
  working: boolean;
  /** Why the last attempt did not go through. */
  problem: StepProblem | null;
  onAction: (action: string) => void;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
}) {
  const formId = useId();
  const earlier = useEarlierBills(payment, payments, moduleWide);
  const [reading, setReading] = useState(false);
  const preview = canAct && action ? previewStepAction(workflow, stage, action, payment, userId) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(new FormData(event.currentTarget));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent size={canAct ? '2xl' : 'lg'} className="gap-4">
        <DialogHeader className="shrink-0 pr-16">
          <DialogTitle className="break-words leading-snug">{payment.title}</DialogTitle>
          <DialogDescription>{canAct ? stage.name : `Now at: ${whereNow(payment)}`}</DialogDescription>
        </DialogHeader>

        <DialogBody>
          <div className={canAct ? 'grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:grid-rows-[auto_1fr]' : 'space-y-4'}>
            <div className="min-w-0"><KeyFacts payment={payment} today={today} /></div>
            {canAct && (
              // Second in the source, so a phone shows the form straight after the key facts; from
              // `lg` it takes the right-hand column beside both blocks.
              <div className="min-w-0 space-y-4 rounded-lg border p-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <div>
                  <h3 className="mb-2 text-sm font-semibold" id={`${formId}-actions`}>What do you want to do?</h3>
                  <div role="group" aria-labelledby={`${formId}-actions`} className="flex flex-wrap gap-2">
                    {stage.actions.map((item) => (
                      <Button key={item} type="button" size="sm" variant={item === action ? (DESTRUCTIVE_ACTIONS.includes(item) ? 'destructive' : 'default') : 'outline'} aria-pressed={item === action} disabled={working} onClick={() => onAction(item)}>
                        {item}
                      </Button>
                    ))}
                  </div>
                </div>
                {action && (
                  <form id={formId} key={`${payment.id}:${action}`} onSubmit={submit}>
                    <StepActionFields payment={payment} stage={stage} action={action} fields={fields} checklist={checklist} settings={settings} earlier={earlier.bills} onReading={setReading} />
                  </form>
                )}
              </div>
            )}
            <div className="min-w-0"><Background payment={payment} earlier={earlier} /></div>
          </div>
        </DialogBody>

        {problem && canAct && (
          <div role="alert" className="flex shrink-0 gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p><span className="font-semibold">{problem.title}</span>{problem.description ? `: ${problem.description}` : ''}</p>
          </div>
        )}

        {/* Its own line, not in the footer: that stacks upside down on a phone. */}
        {preview?.finishes && <ExpenseHandOffNote key={payment.id} payment={payment} expense={settings.expense} entersBill={action === 'Submit Bill'} />}
        {preview && !preview.finishes && (
          <p className={`shrink-0 text-sm ${preview.blocked ? 'text-amber-700' : 'text-muted-foreground'}`}>
            {preview.blocked && <AlertTriangle className="mr-1.5 inline h-4 w-4" aria-hidden="true" />}
            {preview.text}
          </p>
        )}

        <DialogFooter className="gap-2 sm:items-center sm:space-x-0">
          {canOpenPayment && (
            <Button asChild variant="ghost"><Link href={`/recurring-payments/payments/${payment.id}`}>Open payment page</Link></Button>
          )}
          <Button type="button" variant="outline" disabled={working} onClick={onClose}>{canAct ? 'Cancel' : 'Close'}</Button>
          {canAct && action && (
            <Button type="submit" form={formId} disabled={working || reading} variant={DESTRUCTIVE_ACTIONS.includes(action) ? 'destructive' : 'default'}>
              {working && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Confirm: {action}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** After an action, with more waiting: what happened, and straight on to the next payment. */
export function StepDoneDialog({ title, outcome, toExpenses, next, remaining, onNext, onClose }: { title: string; outcome: string; /** Offers the Expense Requests page, for a payment that has just gone there. */ toExpenses: boolean; next: PaymentObligation; remaining: number; onNext: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" className="gap-4" windowControls={false}>
        <DialogHeader className="pr-6">
          <DialogTitle className="flex items-start gap-2 leading-snug">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
            {title}
          </DialogTitle>
          <DialogDescription>
            {outcome}
            {toExpenses && <> <Link href={EXPENSE_REQUESTS_HREF} className="font-medium text-primary underline-offset-2 hover:underline">Expense Requests</Link></>}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3">
          <div className="col-span-2 min-w-0">
            <dt className="text-xs text-muted-foreground">Next in your queue ({remaining} waiting)</dt>
            <dd className="mt-0.5 break-words text-sm font-semibold">{next.title}</dd>
          </div>
          <Fact label="Vendor">{next.vendorName}</Fact>
          <Fact label="Amount">{currency(obligationAmountOf(next))}</Fact>
        </dl>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="outline" onClick={onClose}>Back to the list</Button>
          <Button type="button" autoFocus onClick={onNext} className="min-w-0">
            <span className="truncate">Next: {next.title}</span>
            <ArrowRight className="ml-2 h-4 w-4 shrink-0" aria-hidden="true" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
