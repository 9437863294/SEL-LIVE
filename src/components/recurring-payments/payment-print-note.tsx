'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { CompanyFooterLine, CompanyLetterhead, SignatureBlock } from '@/components/shared/company-letterhead';
import { useUiText } from '@/hooks/use-company-profile';
import { rupeesInWords } from '@/lib/bank-balance-transfer';
import { effectiveStatus, maskAccount, outstandingAmountOf, type PaymentObligation, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { workflowProgress, type RpTransaction } from '@/lib/recurring-payments-action-rules';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { dateTime } from './payment/format';

/**
 * The printable payment note: one A4 sheet with the letterhead, the bill, what was paid, who
 * approved it and when, and room to sign.
 *
 * Rendered beside the page and shown only in print; `@media print` in globals.css hides the
 * application around `.rp-print-document`. Everything comes from the record itself, so the note says
 * what was approved and paid rather than how the screen looked.
 */

/** To the paisa: a printed note is reconciled against the bank, and the amount is also in words. */
const money = (value: number | undefined) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(value) || 0);

const CELL = 'border border-neutral-400 px-2 py-1 align-top';
const HEAD = `${CELL} text-left text-[8.5pt] font-semibold`;

function Heading({ children }: { children: string }) {
  return <h2 className="mb-1 mt-3 text-[10pt] font-bold">{children}</h2>;
}

export default function PaymentPrintNote({ payment, workflow, nameOf, transactions }: {
  payment: PaymentObligation;
  workflow: RecurringWorkflowStep[];
  nameOf: (id?: string) => string;
  /** Without the reversed ones. */
  transactions: RpTransaction[];
}) {
  const t = useUiText();
  const [printedAt, setPrintedAt] = useState(() => Date.now());
  useEffect(() => {
    // Stamped as the print dialog opens: the page may have been open for hours.
    const stamp = () => flushSync(() => setPrintedAt(Date.now()));
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);

  const billed = Number(payment.billAmount || 0) > 0;
  const gross = Number(payment.billAmount || payment.expectedAmount || 0);
  const net = Number(payment.netPayableAmount || gross);
  const paid = Number(payment.paidAmount || 0);
  const settledOtherwise = Number(payment.settledAmount || paid) - paid;
  const facts: Array<[string, string]> = [
    ['Vendor', payment.vendorName],
    ['Vendor account', maskAccount(payment.accountNumber)],
    ['Bill number', payment.billNumber || 'Not received'],
    ['Bill date', formatDay(payment.billDate || payment.billReceivedDate)],
    ['Billing period', `${formatDay(payment.billingPeriodStart)} – ${formatDay(payment.billingPeriodEnd)}`],
    ['Due date', formatDay(payment.dueDate)],
    ['Category', payment.category],
    ['Project / branch', payment.projectName || payment.branchName || 'Organization-wide'],
    ['Department', payment.department || ''],
    ['Cost centre / ledger', [payment.costCentre, payment.ledger].filter(Boolean).join(' / ')],
    ['Payment owner', nameOf(payment.assignedTo)],
    ['Status', effectiveStatus(payment)],
  ];
  const amounts = [
    { label: billed ? 'Bill amount' : 'Expected amount (bill not received)', value: gross },
    { label: 'Tax in the bill', value: Number(payment.taxAmount || 0), optional: true },
    { label: 'Less: TDS to deduct', value: -Number(payment.tdsAmount || 0), optional: true },
    { label: 'Less: other deductions', value: -Number(payment.deductionAmount || 0), optional: true },
    { label: 'Adjustment', value: Number(payment.adjustmentAmount || 0), optional: true },
    { label: 'Net payable', value: net, strong: true },
    { label: 'Paid', value: paid },
    // Settled includes these; printed as "paid to date" they made the vendor look paid more than it was.
    { label: 'TDS, deductions and adjustments recorded', value: settledOtherwise, optional: true },
    { label: 'Outstanding', value: outstandingAmountOf(payment), strong: true },
  ].filter((row) => !row.optional || Math.abs(row.value) > 0.004);
  const rowsOfTwo = Array.from({ length: Math.ceil(facts.length / 2) }, (_, index) => facts.slice(index * 2, index * 2 + 2));
  const words = rupeesInWords(net);

  return (
    <section className="hidden bg-white text-[9.5pt] leading-snug text-black print:block">
      <CompanyLetterhead compact title="Payment Note" subtitle={payment.title} />

      <table className="mt-3 w-full border-collapse">
        <tbody>
          {rowsOfTwo.map((pair) => (
            <tr key={pair[0][0]}>
              {pair.flatMap(([label, value]) => [
                <th key={label} scope="row" className={`${HEAD} w-[17%]`}>{label}</th>,
                <td key={`${label}-value`} className={`${CELL} w-[33%]`}>{value || '—'}</td>,
              ])}
            </tr>
          ))}
        </tbody>
      </table>

      <Heading>Amount</Heading>
      <table className="w-full border-collapse">
        <tbody>
          {amounts.map((row) => (
            <tr key={row.label} className={row.strong ? 'font-bold' : undefined}>
              <td className={CELL}>{row.label}</td>
              <td className={`${CELL} w-[28%] text-right tabular-nums`}>{row.value < 0 ? `(${money(-row.value)})` : money(row.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {words && <p className="mt-1"><span className="font-semibold">Net payable in words:</span> {words}</p>}

      {transactions.length > 0 && (
        <>
          <Heading>Payments made</Heading>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={HEAD}>Date</th>
                <th className={HEAD}>Mode</th>
                <th className={HEAD}>Reference</th>
                <th className={HEAD}>Bank account</th>
                <th className={`${HEAD} text-right`}>TDS</th>
                <th className={`${HEAD} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {[...transactions].reverse().map((item) => (
                <tr key={item.id}>
                  <td className={CELL}>{formatDay(item.paymentDate)}</td>
                  <td className={CELL}>{item.mode}</td>
                  <td className={`${CELL} break-all`}>{item.transactionReference || item.chequeNumber || '—'}</td>
                  <td className={CELL}>{maskAccount(item.bankAccount) || '—'}</td>
                  <td className={`${CELL} text-right tabular-nums`}>{item.tdsAmount ? money(item.tdsAmount) : '—'}</td>
                  <td className={`${CELL} text-right tabular-nums`}>{money(item.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <Heading>Workflow and approvals</Heading>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={HEAD}>Step</th>
            <th className={HEAD}>By</th>
            <th className={HEAD}>Date and time</th>
            <th className={HEAD}>Result</th>
          </tr>
        </thead>
        <tbody>
          {workflowProgress(payment, workflow, printedAt).map((step) => (
            <tr key={step.id}>
              <td className={CELL}>{step.name}</td>
              <td className={CELL}>{(step.state === 'current' ? step.holders.map(nameOf) : [...step.by].reverse()).filter(Boolean).join(', ') || '—'}</td>
              <td className={CELL}>{step.at ? dateTime(step.at) : '—'}</td>
              <td className={CELL}>{{ done: 'Done', current: 'Pending', waiting: 'Not started', skipped: 'Skipped', stopped: 'Rejected' }[step.state]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {payment.description && (
        <>
          <Heading>Description</Heading>
          <p className="whitespace-pre-wrap">{payment.description}</p>
        </>
      )}

      <SignatureBlock className="mt-6 break-inside-avoid" labels={[t('preparedBy'), t('checkedBy', 'Verified by'), t('authorisedSignatory', 'Authorised by')]} />
      <p className="mt-3 text-[8pt]">Payment ID {payment.id}. Printed on {dateTime(printedAt)}. Shows the record as it stood then.</p>
      <CompanyFooterLine className="mt-1" />
    </section>
  );
}
