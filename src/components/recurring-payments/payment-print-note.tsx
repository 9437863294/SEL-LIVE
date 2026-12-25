'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { CompanyFooterLine, CompanyLetterhead, SignatureBlock } from '@/components/shared/company-letterhead';
import { useUiText } from '@/hooks/use-company-profile';
import { rupeesInWords } from '@/lib/bank-balance-transfer';
import { effectiveStatus, maskAccount, outstandingAmountOf, type PaymentObligation, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { expenseJourney, isFromBank, workflowProgress, type JourneyStop, type RpTransaction } from '@/lib/recurring-payments-action-rules';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { dateTime } from './payment/format';

/**
 * The printable payment note: one A4 sheet with the letterhead, the bill, who approved it and when,
 * the request it was paid by with its vouchers and UTRs, and room to sign.
 *
 * Rendered beside the page and shown only in print; `@media print` in globals.css hides the
 * application around `.rp-print-document`. Everything comes from the record itself, so the note says
 * what was approved and paid rather than how the screen looked.
 */

/** To the paisa: a printed note is reconciled against the bank, and the amount is also in words. */
const money = (value: number | undefined) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(value) || 0);

const RESULT = { done: 'Done', current: 'Pending', waiting: 'Not started', skipped: 'Skipped', stopped: 'Rejected' };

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
  const link = payment.expense?.requestNo && payment.expense.state !== 'to-send' ? payment.expense : undefined;
  // What Daily Requisition will pay after its GST and TDS check, once it has the request.
  const checkedNet = link?.receptionNo && link.state === 'sent' ? Number(link.net || 0) : 0;
  const net = checkedNet > 0 ? checkedNet + Number(link?.priorPaid || 0) : Number(payment.netPayableAmount || gross);
  const paid = Number(payment.paidAmount || 0);
  // Not TDS, though the bill counts as settled: what was paid too little, or too much.
  const difference = Number(link?.difference || 0);
  const settledOtherwise = Number(payment.settledAmount || paid) - paid - difference;
  const isTaxKnown = Number(payment.tdsAmount || 0) + Number(payment.deductionAmount || 0) > 0;
  const voucherNoOf = new Map((link?.vouchers ?? []).map((voucher) => [voucher.id, voucher.voucherNo]));
  const requestNo = link?.requestNo || payment.expenseRequestNo || '';
  /** The number each stop after the bill's own steps is known by. */
  const numberAt: Record<JourneyStop['id'], string> = { expenses: requestNo, requisition: link?.receptionNo || '', paid: [...new Set(voucherNoOf.values())].join(', ') };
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
    ['Expense request no.', requestNo || 'Not raised'],
    ['Reception no.', link?.receptionNo || (link ? 'Not received yet' : '')],
  ];
  const amounts = [
    { label: billed ? 'Bill amount' : 'Expected amount (bill not received)', value: gross },
    { label: 'Tax in the bill', value: Number(payment.taxAmount || 0), optional: true },
    { label: 'Less: TDS', value: -Number(payment.tdsAmount || 0), optional: true },
    { label: 'Less: other deductions', value: -Number(payment.deductionAmount || 0), optional: true },
    { label: 'Adjustment', value: Number(payment.adjustmentAmount || 0), optional: true },
    // The payment is told the TDS only once money goes out; until then, only what is left to pay.
    { label: 'Less: taken off in Daily Requisition', value: checkedNet > 0 && !isTaxKnown ? net - gross : 0, optional: true },
    { label: 'Net payable', value: net, strong: true },
    { label: 'Paid', value: paid },
    // Settled includes these; printed as "paid to date" they made the vendor look paid more than it was.
    { label: 'TDS, deductions and adjustments', value: settledOtherwise, optional: true },
    { label: difference > 0 ? 'Paid less than the bill' : 'Paid more than the bill', value: Math.abs(difference), optional: true },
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
                <th className={HEAD}>Voucher no.</th>
                <th className={HEAD}>Mode</th>
                <th className={HEAD}>UTR or cheque no.</th>
                <th className={HEAD}>Bank account</th>
                <th className={`${HEAD} text-right`}>TDS</th>
                <th className={`${HEAD} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {[...transactions].sort((a, b) => String(a.paymentDate || '').localeCompare(String(b.paymentDate || ''))).map((item) => (
                <tr key={item.id}>
                  <td className={CELL}>{formatDay(item.paymentDate)}</td>
                  <td className={CELL}>{voucherNoOf.get(item.id) || (isFromBank(item) ? 'No voucher' : 'Recorded by hand')}</td>
                  <td className={CELL}>{item.mode}</td>
                  <td className={`${CELL} break-all`}>{item.transactionReference || item.chequeNumber || '—'}</td>
                  <td className={CELL}>{(isFromBank(item) ? item.bankAccount : maskAccount(item.bankAccount)) || '—'}</td>
                  <td className={`${CELL} text-right tabular-nums`}>{item.tdsAmount ? money(item.tdsAmount) : '—'}</td>
                  <td className={`${CELL} text-right tabular-nums`}>{money(item.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <Heading>Approvals and payment</Heading>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={HEAD}>Step</th>
            <th className={HEAD}>By, or its number there</th>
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
              <td className={CELL}>{RESULT[step.state]}</td>
            </tr>
          ))}
          {expenseJourney(payment, workflow).map((stop) => (
            <tr key={stop.id}>
              <td className={CELL}>{stop.name}</td>
              <td className={CELL}>{(stop.state !== 'waiting' && numberAt[stop.id]) || '—'}</td>
              <td className={CELL}>{stop.day ? formatDay(stop.day) : stop.since ? dateTime(stop.since) : '—'}</td>
              <td className={CELL}>{stop.label}</td>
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
