import type { PaymentObligation, PaymentTransaction } from '@/lib/recurring-payments';
import { isVoided } from '../../../lib/recurring-payments-analytics.ts';
import { obligationAmountOf } from '../../../lib/recurring-payments-obligation.ts';

/**
 * A vendor's statement of account: every bill raises what is owed, every instalment (and the TDS and
 * deductions settled with it) brings it down.
 *
 * What counts as a bill: a received bill, on its bill date. A payment still waiting for its bill is
 * an estimate, not a debt, so it stays out of the balance and is counted apart in `unbilled`. If
 * money has already been paid against one, the estimate stands in for the bill, or the balance would
 * read as an advance. A cancelled, waived or rejected payment owes nothing further, so it enters only
 * for as much as was actually settled on it.
 *
 * Pure: the caller loads the instalments. Dates are `YYYY-MM-DD`.
 */

export type StatementTransaction = PaymentTransaction & { reversed?: boolean };

export interface StatementLine {
  id: string;
  date: string;
  kind: 'Bill' | 'Payment';
  particulars: string;
  /** The bill number, or the UTR or cheque number of an instalment. */
  reference: string;
  paymentId: string;
  billed: number;
  paid: number;
  tds: number;
  /** Deductions and adjustments settled with the instalment. */
  deductions: number;
  /** Owed to the vendor after this line; negative is an advance. */
  balance: number;
}

export interface VendorStatement {
  opening: number;
  closing: number;
  lines: StatementLine[];
  totals: { billed: number; paid: number; tds: number; deductions: number };
  /** Due in the period with no bill received yet, so not in the balance. */
  unbilled: { count: number; amount: number };
}

const settledOf = (payment: PaymentObligation) => Number(payment.settledAmount || payment.paidAmount || 0);

/**
 * The payments whose instalments must be read to place money in a period starting on `from`. One whose
 * latest payment was before the period is settled history: its stored total goes into the opening
 * balance, and its instalments need not be read.
 */
export function paymentsNeedingInstalments(payments: readonly PaymentObligation[], from: string): PaymentObligation[] {
  return payments.filter((payment) => settledOf(payment) > 0 && (!payment.paymentDate || payment.paymentDate.slice(0, 10) >= from));
}

type Entry = Omit<StatementLine, 'balance'>;

function entriesOf(payment: PaymentObligation, transactions: readonly StatementTransaction[] | undefined): Entry[] {
  const settled = settledOf(payment);
  const hasBill = Number(payment.billAmount) > 0;
  if (!settled && (isVoided(payment) || !hasBill)) return [];

  const billDate = (payment.billDate || payment.billReceivedDate || payment.dueDate || '').slice(0, 10);
  const note = isVoided(payment) ? ` (${payment.status.toLowerCase()}, counted up to what was paid)` : hasBill ? '' : ' (estimate, bill not recorded)';
  const entries: Entry[] = [{
    id: `${payment.id}:bill`,
    date: billDate,
    kind: 'Bill',
    particulars: `${payment.title}${note}`,
    reference: payment.billNumber || '',
    paymentId: payment.id,
    billed: isVoided(payment) ? settled : obligationAmountOf(payment),
    paid: 0,
    tds: 0,
    deductions: 0,
  }];
  if (!settled) return entries;

  let recorded = 0;
  for (const item of transactions ?? []) {
    // A reversed instalment was taken back out of the payment's totals, so it never settled anything.
    if (item.reversed === true) continue;
    const paid = Number(item.amount || 0);
    const tds = Number(item.tdsAmount || 0);
    const deductions = Number(item.deductionAmount || 0) + Number(item.adjustmentAmount || 0);
    recorded += paid + tds + deductions;
    entries.push({
      id: `${payment.id}:${item.id}`,
      date: (item.paymentDate || payment.paymentDate || billDate).slice(0, 10),
      kind: 'Payment',
      particulars: `Paid by ${item.mode || 'unrecorded mode'}, ${payment.title}`,
      reference: item.transactionReference || item.chequeNumber || '',
      paymentId: payment.id,
      billed: 0,
      paid,
      tds,
      deductions,
    });
  }

  // Settled without instalments on record (or not read, for a period it lies before): one line for the
  // rest, so the closing balance agrees with what the payment itself says is outstanding.
  const rest = settled - recorded;
  if (rest > 0.5) {
    const paid = recorded ? rest : Math.min(rest, Number(payment.paidAmount || rest));
    entries.push({
      id: `${payment.id}:rest`,
      date: (payment.paymentDate || payment.dueDate || billDate).slice(0, 10),
      kind: 'Payment',
      particulars: `Paid, instalment details not recorded, ${payment.title}`,
      reference: payment.transactionReference || '',
      paymentId: payment.id,
      billed: 0,
      paid,
      tds: 0,
      deductions: rest - paid,
    });
  }
  return entries;
}

const effectOf = (entry: Entry) => entry.billed - entry.paid - entry.tds - entry.deductions;
/** Paise only: sums of floats otherwise drift to 0.30000000000000004. */
const paise = (value: number) => Math.round(value * 100) / 100;

export function buildVendorStatement(
  payments: readonly PaymentObligation[],
  transactionsByPayment: ReadonlyMap<string, readonly StatementTransaction[]>,
  period: { from: string; to: string },
): VendorStatement {
  const entries = payments.flatMap((payment) => entriesOf(payment, transactionsByPayment.get(payment.id)));
  const opening = paise(entries.filter((entry) => entry.date < period.from).reduce((sum, entry) => sum + effectOf(entry), 0));
  const inPeriod = entries
    .filter((entry) => entry.date >= period.from && entry.date <= period.to)
    // On one day the bill comes before the money paid against it.
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.kind === 'Payment') - Number(b.kind === 'Payment') || a.particulars.localeCompare(b.particulars));

  let balance = opening;
  const totals = { billed: 0, paid: 0, tds: 0, deductions: 0 };
  const lines = inPeriod.map((entry) => {
    balance = paise(balance + effectOf(entry));
    totals.billed = paise(totals.billed + entry.billed);
    totals.paid = paise(totals.paid + entry.paid);
    totals.tds = paise(totals.tds + entry.tds);
    totals.deductions = paise(totals.deductions + entry.deductions);
    return { ...entry, balance };
  });

  const waiting = payments.filter(
    (payment) => !isVoided(payment) && !(Number(payment.billAmount) > 0) && !settledOf(payment) && payment.dueDate >= period.from && payment.dueDate <= period.to,
  );
  return {
    opening,
    closing: balance,
    lines,
    totals,
    unbilled: { count: waiting.length, amount: waiting.reduce((sum, payment) => sum + obligationAmountOf(payment), 0) },
  };
}
