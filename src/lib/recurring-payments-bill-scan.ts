import { billDay, billMoney, couldBeSameParty, fillFromBill, sameAccount, type BillFill, type BillScan } from './bill-scan.ts';
import { billingPeriodAdjustmentWindow } from './recurring-payments-schedule.ts';

/**
 * What a scanned bill puts in the Submit Bill form, and what on it does not fit the payment. The
 * received date is left alone: it is when the bill reached the person, which no bill says.
 *
 * Pure: tests/recurring-payments-bill-scan.test.mjs.
 */

export const SUBMIT_BILL_SCAN_FIELDS = ['billNumber', 'billDate', 'billAmount', 'taxAmount', 'billingPeriodStart', 'billingPeriodEnd'] as const;
export type SubmitBillScanField = (typeof SUBMIT_BILL_SCAN_FIELDS)[number];

export interface BilledPayment {
  vendorName: string;
  accountNumber?: string;
  dueDate: string;
}

export function submitBillFromScan(
  scan: BillScan,
  payment: BilledPayment,
  period: { generated: { start: string; end: string }; days: number },
): { read: Partial<Record<SubmitBillScanField, string>>; warnings: string[] } {
  const read: Partial<Record<SubmitBillScanField, string>> = {
    billNumber: scan.billNumber,
    billDate: scan.billDate,
    billAmount: scan.totalAmount === null ? '' : String(scan.totalAmount),
    // A bill that says it has no GST leaves the box empty: 0 and "not recorded" read the same there.
    taxAmount: scan.gstAmount === null ? '' : String(scan.gstAmount),
  };
  const warnings: string[] = [];
  if (!scan.isBill) return { read: {}, warnings };

  if (scan.totalAmount === null) warnings.push('The bill’s total could not be read. Check the final bill amount.');
  if (scan.vendorName && !couldBeSameParty(scan.vendorName, payment.vendorName)) {
    warnings.push(`The bill is from ${scan.vendorName}. This payment is to ${payment.vendorName}.`);
  }
  if (scan.accountNumber && payment.accountNumber && !sameAccount(scan.accountNumber, payment.accountNumber)) {
    warnings.push(`The bill is for account ${scan.accountNumber}. This payment is for ${payment.accountNumber}.`);
  }
  if (scan.arrears !== null) {
    warnings.push(`The bill includes ${billMoney(scan.arrears)} from earlier bills. Check that it is not already being paid.`);
  }
  if (scan.dueDate && payment.dueDate && scan.dueDate < payment.dueDate) {
    warnings.push(`The bill says to pay by ${billDay(scan.dueDate)}. This payment is due on ${billDay(payment.dueDate)}.`);
  }
  if (scan.periodStart && scan.periodEnd && period.generated.start && period.generated.end) {
    const window = billingPeriodAdjustmentWindow(period.generated, period.days);
    const fits = scan.periodStart >= window.startMin && scan.periodStart <= window.startMax && scan.periodEnd >= window.endMin && scan.periodEnd <= window.endMax;
    if (fits) {
      read.billingPeriodStart = scan.periodStart;
      read.billingPeriodEnd = scan.periodEnd;
    } else {
      warnings.push(`The bill covers ${billDay(scan.periodStart)} to ${billDay(scan.periodEnd)}, which is outside what this payment allows. The billing period was not changed.`);
    }
  }
  return { read, warnings };
}

/** Boxes that say something about one bill only: left over from another, they are wrong. */
const OF_ONE_BILL: readonly SubmitBillScanField[] = ['billNumber', 'billDate', 'taxAmount'];

/**
 * Fills the form from a bill. A payment returned for correction opens with its last submission, so
 * what this bill does not say is cleared rather than left from the old one (`cleared`): GST from the
 * old bill beside the new bill's amount would be paid as if it were on it.
 */
export function fillSubmitBill(
  current: Record<SubmitBillScanField, string>,
  opening: Record<SubmitBillScanField, string>,
  read: Partial<Record<SubmitBillScanField, string>>,
  last: Partial<Record<SubmitBillScanField, string>>,
): BillFill<SubmitBillScanField> & { cleared: SubmitBillScanField[]; last: Partial<Record<SubmitBillScanField, string>> } {
  const result = fillFromBill(current, opening, read, last);
  const isReading = Object.values(read).some(Boolean);
  const cleared = isReading ? OF_ONE_BILL.filter((key) => !read[key] && opening[key] !== '' && result.values[key] === opening[key]) : [];
  for (const key of cleared) result.values[key] = '';
  return { ...result, cleared, last: Object.fromEntries([...result.filled, ...cleared].map((key) => [key, result.values[key]])) };
}
