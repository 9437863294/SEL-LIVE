'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Building2, FileText, Files, MapPin, Repeat, Users } from 'lucide-react';
import { ClampedText } from '@/components/shared/clamped-text';
import { StatusBadge } from '@/components/shared/status-badge';
import {
  currency,
  effectiveStatus,
  hasPaymentProof,
  maskAccount,
  obligationAmountOf,
  type PaymentObligation,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { formatDay, isVoided } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RpEmpty, RpPanel } from '../rp-ui';
import { dateTime, isLink, signedPercent } from './format';
import type { PaymentRecord } from './use-payment-record';

/* ── label and value ────────────────────────────────────────────────────────────────────────── */

const NOT_RECORDED = <span className="font-normal text-muted-foreground">Not recorded</span>;

/** `null` leaves the row out; an empty value reads "Not recorded". */
type Fact = [label: string, value: ReactNode] | null;

function Facts({ items, columns = 1 }: { items: Fact[]; columns?: 1 | 2 }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-8 text-sm', columns === 2 && 'sm:grid-cols-2')}>
      {items.map((item) => item && (
        <div key={item[0]} className="flex min-w-0 items-baseline justify-between gap-4 border-b py-2">
          <dt className="shrink-0 text-muted-foreground">{item[0]}</dt>
          <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{item[1] || NOT_RECORDED}</dd>
        </div>
      ))}
    </dl>
  );
}

const TextLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="inline-flex items-center gap-1 text-primary hover:underline">
    <span className="min-w-0">{children}</span><ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  </Link>
);

/* ── the bill ───────────────────────────────────────────────────────────────────────────────── */

export function BillPanel({ payment }: { payment: PaymentObligation }) {
  const bill = Number(payment.billAmount || 0);
  const moved = payment.generatedBillingPeriodStart
    && (payment.generatedBillingPeriodStart !== payment.billingPeriodStart || payment.generatedBillingPeriodEnd !== payment.billingPeriodEnd);
  const period = (from?: string, to?: string) => (from || to ? `${formatDay(from)} – ${formatDay(to)}` : '');
  const money = (label: string, value: number | undefined): Fact => (value ? [label, currency(value)] : null);
  const earlier = payment.varianceComparisons || {};
  const comparisons = [
    { label: 'Previous bill', amount: earlier.previous },
    { label: 'Average of 3 bills', amount: earlier.average3 },
    { label: 'Average of 6 bills', amount: earlier.average6 },
    { label: 'Expected amount', amount: payment.expectedAmount },
    { label: 'Maximum allowed', amount: payment.maximumAmount },
  ].filter((item) => Number(item.amount) > 0);

  return (
    <RpPanel title="Bill" icon={FileText}>
      <Facts
        columns={2}
        items={[
          ['Billing period', period(payment.billingPeriodStart, payment.billingPeriodEnd)],
          moved ? ['Period moved from', period(payment.generatedBillingPeriodStart, payment.generatedBillingPeriodEnd)] : null,
          ['Bill number', payment.billNumber || (bill ? '' : 'Not received')],
          payment.billDate ? ['Bill date', formatDay(payment.billDate)] : null,
          payment.billReceivedDate ? ['Received on', formatDay(payment.billReceivedDate)] : payment.expectedBillDate ? ['Bill expected on', formatDay(payment.expectedBillDate)] : null,
          bill ? ['Bill amount', currency(bill)] : ['Expected amount', currency(payment.expectedAmount)],
          money('Tax in the bill', payment.taxAmount),
          money('TDS to deduct', payment.tdsAmount),
          money('Other deductions', payment.deductionAmount),
          money('Adjustment', payment.adjustmentAmount),
          money('Net payable', payment.netPayableAmount),
          payment.expenseRequestNo ? ['Expense request', payment.expenseRequestNo] : null,
        ]}
      />
      {payment.description && (
        <div className="pt-3 text-sm">
          <p className="mb-0.5 text-muted-foreground">Description</p>
          <ClampedText text={payment.description} lines={3} />
        </div>
      )}
      {bill > 0 && comparisons.length > 0 && (
        <div className="pt-4">
          <h3 className="mb-1 text-sm font-semibold">Compared with earlier bills</h3>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-1.5 text-left font-medium">Against</th>
                <th scope="col" className="py-1.5 text-right font-medium">Amount</th>
                <th scope="col" className="py-1.5 text-right font-medium">This bill</th>
              </tr>
            </thead>
            <tbody>
              {comparisons.map(({ label, amount }) => {
                const difference = ((bill - Number(amount)) / Number(amount)) * 100;
                const over = label === 'Maximum allowed' && bill > Number(amount);
                return (
                  <tr key={label} className="border-b last:border-0">
                    <td className="py-1.5">{label}</td>
                    <td className="py-1.5 text-right tabular-nums">{currency(Number(amount))}</td>
                    <td className={cn('py-1.5 text-right tabular-nums', over && 'font-semibold text-rose-700')}>
                      {over && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-label="Above the limit" />}
                      {Math.abs(difference) < 0.05 ? 'Same' : signedPercent(difference)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </RpPanel>
  );
}

/* ── documents ──────────────────────────────────────────────────────────────────────────────── */

/** What should be on file by now and is not. */
function missingDocuments(payment: PaymentObligation): string[] {
  const documents = payment.documentReferences || [];
  const missing: string[] = [];
  const hasBill = documents.some((item) => item.action === 'Submit Bill' || item.action === 'Manual Payment Created' || /bill|invoice/i.test(item.category || ''));
  if (Number(payment.billAmount) > 0 && !hasBill) missing.push('Vendor bill');
  if (Number(payment.paidAmount) > 0 && !hasPaymentProof(payment)) missing.push('Payment receipt');
  return missing;
}

export function DocumentsPanel({ payment, workflow, nameOf }: { payment: PaymentObligation; workflow: RecurringWorkflowStep[]; nameOf: (id?: string) => string }) {
  const documents = payment.documentReferences || [];
  const missing = missingDocuments(payment);
  const stepName = (stepId: string) => workflow.find((step) => step.id === stepId)?.name;
  return (
    <RpPanel title="Documents" icon={Files}>
      {missing.length > 0 && (
        <p className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span><span className="font-medium">Missing:</span> {missing.join(', ')}</span>
        </p>
      )}
      {documents.length ? (
        <ul className="divide-y rounded-lg border">
          {documents.map((document, index) => {
            const name = document.category || stepName(document.stepId) || document.action;
            const version = Number(document.version) > 1 ? ` (version ${document.version})` : '';
            return (
              <li key={`${document.reference}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 text-sm">
                {isLink(document.reference) ? (
                  <a href={document.reference} target="_blank" rel="noreferrer" className="min-w-0 font-medium text-primary hover:underline">{name}{version}</a>
                ) : (
                  // Filed as a number rather than a file, so there is nothing to open.
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{name}{version}: {document.reference}</span>
                )}
                <span className="text-xs text-muted-foreground">{[nameOf(document.addedBy), dateTime(document.addedAt)].filter(Boolean).join(', ')}</span>
              </li>
            );
          })}
        </ul>
      ) : !missing.length ? <RpEmpty className="min-h-20">No documents yet.</RpEmpty> : null}
    </RpPanel>
  );
}

/* ── side column ────────────────────────────────────────────────────────────────────────────── */

export function ChargePanel({ payment }: { payment: PaymentObligation }) {
  return (
    <RpPanel title="Where it is charged" icon={MapPin}>
      <Facts
        items={[
          ['Project', payment.projectName || (payment.branchName ? 'None' : 'Organization-wide')],
          payment.branchName ? ['Branch', payment.branchName] : null,
          ['Department', payment.department],
          ['Category', payment.category],
          ['Cost centre', payment.costCentre],
          ['Ledger', payment.ledger],
        ]}
      />
    </RpPanel>
  );
}

export function PeoplePanel({ payment, nameOf }: { payment: PaymentObligation; nameOf: (id?: string) => string }) {
  const approvers = payment.approvalLevels?.length ? payment.approvalLevels : [payment.approverId];
  return (
    <RpPanel title="People" icon={Users} info="Verifier, approver and accounts are the people named on the master. Where the workflow names its own people for a step, those are used.">
      <Facts
        items={[
          ['Owner', nameOf(payment.assignedTo) || 'Not set'],
          ['Backup', nameOf(payment.backupAssignedTo) || 'Not set'],
          ['Verifier', nameOf(payment.verifierId) || 'Set by the workflow'],
          [approvers.length > 1 ? 'Approvers' : 'Approver', approvers.map(nameOf).filter(Boolean).join(payment.approvalMode === 'Parallel' ? ', ' : ', then ') || 'Set by the workflow'],
          ['Accounts', nameOf(payment.accountsProcessorId) || 'Set by the workflow'],
        ]}
      />
    </RpPanel>
  );
}

export function VendorPanel({ payment, vendorId }: { payment: PaymentObligation; vendorId: string | null }) {
  return (
    <RpPanel title="Vendor" icon={Building2}>
      <Facts
        items={[
          ['Name', vendorId ? <TextLink key="vendor" href={`/recurring-payments/vendors/${vendorId}`}>{payment.vendorName}</TextLink> : payment.vendorName],
          ['Account', maskAccount(payment.accountNumber)],
        ]}
      />
    </RpPanel>
  );
}

/** The master behind the payment, with the cycle before and after it. */
export function CyclesPanel({ payment, neighbours }: { payment: PaymentObligation; neighbours: PaymentRecord['neighbours'] }) {
  const { previous, next } = neighbours;
  const now = obligationAmountOf(payment);
  const before = previous && !isVoided(previous) ? obligationAmountOf(previous) : 0;
  const change = before && !isVoided(payment) ? ((now - before) / before) * 100 : null;
  return (
    <RpPanel title="Recurring payment" icon={Repeat} aside={<span className="text-sm"><TextLink href={`/recurring-payments/masters/${payment.masterId}`}>Open master</TextLink></span>}>
      <ul className="divide-y text-sm">
        <Cycle label="Previous" payment={previous} empty="This is the first cycle." />
        <Cycle label="Next" payment={next} empty="Not generated yet." />
      </ul>
      {change !== null && (
        <p className="border-t pt-2 text-sm text-muted-foreground">
          {Math.abs(change) < 0.05 ? 'Same amount as the previous cycle.' : `${signedPercent(change)} against the previous cycle.`}
        </p>
      )}
    </RpPanel>
  );
}

function Cycle({ label, payment, empty }: { label: string; payment: PaymentObligation | null; empty: string }) {
  return (
    <li className="py-2 first:pt-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      {payment ? (
        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Link href={`/recurring-payments/payments/${payment.id}`} className="font-medium text-primary hover:underline">Due {formatDay(payment.dueDate)}</Link>
          <span className="flex items-center gap-2">
            <span className="font-medium tabular-nums">{currency(obligationAmountOf(payment))}</span>
            <StatusBadge status={effectiveStatus(payment)} />
          </span>
        </div>
      ) : <p className="mt-0.5">{empty}</p>}
    </li>
  );
}
