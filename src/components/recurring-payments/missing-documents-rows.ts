import type { PaymentObligation, PaymentStatus } from '../../lib/recurring-payments';
// Explicit extensions: this module is unit-tested directly under Node, whose resolver will not guess them.
import { hasPaymentProof } from '../../lib/recurring-payments-obligation.ts';
import { daysBetween, isVoided } from '../../lib/recurring-payments-analytics.ts';

/** What a payment should carry by now and does not. Pure. */

export type MissingKind = 'bill-document' | 'bill-number' | 'bill-date' | 'reference' | 'proof';

export const MISSING_KINDS: Array<{ key: MissingKind; label: string; info: string }> = [
  { key: 'bill-document', label: 'No bill document', info: 'The bill is in, and no file or reference for it is attached.' },
  { key: 'bill-number', label: 'No bill number', info: 'The bill is in, and its number was not entered.' },
  { key: 'bill-date', label: 'No bill date', info: 'Neither the date on the bill nor the day it was received is entered.' },
  { key: 'reference', label: 'No reference', info: 'Paid other than in cash, with no UTR, reference or cheque number. The UTR of a bank voucher is entered in Bank Balance, often a day later.' },
  { key: 'proof', label: 'No proof of payment', info: 'Paid by hand here, before payments went through Expenses, and no receipt is attached. A bank voucher is its own proof.' },
];

/** The bill has not come in yet, or has been sent back to be collected again. */
const BEFORE_BILL: PaymentStatus[] = ['Draft', 'Scheduled', 'Awaiting Bill'];
/** Reached only with a bill. Any other status (on hold, disputed, a renamed step) needs a bill to show for it. */
const AFTER_BILL: PaymentStatus[] = ['Bill Received', 'Under Verification', 'Pending Approval', 'Approved', 'Payment Processing', 'Payment Failed', 'Partially Paid', 'Paid', 'Paid Receipt Pending', 'Closed'];

export interface MissingInstalment {
  amount?: number;
  mode?: string;
  transactionReference?: string;
  chequeNumber?: string;
}

export interface MissingRules {
  /** The category asks for a bill. */
  billRequired: boolean;
  /** The category asks for proof of payment. */
  proofRequired: boolean;
  /** Organisation controls ask for a transaction reference. */
  referenceRequired: boolean;
}

/** `status` must be the stored one: "Overdue" says nothing about whether the bill is in. */
export function missingFrom(payment: PaymentObligation, instalments: readonly MissingInstalment[], rules: MissingRules): MissingKind[] {
  if (isVoided(payment)) return [];
  const missing: MissingKind[] = [];
  const billRecorded = Number(payment.billAmount) > 0 || Boolean(payment.billReceivedDate || payment.billNumber);
  const billIsIn = !BEFORE_BILL.includes(payment.status) && (billRecorded || AFTER_BILL.includes(payment.status));
  if (rules.billRequired && billIsIn) {
    const attached = (payment.documentReferences || []).some((document) => document.action === 'Submit Bill' || document.category === 'Bill');
    if (!attached) missing.push('bill-document');
    if (!payment.billNumber?.trim()) missing.push('bill-number');
    if (!payment.billDate && !payment.billReceivedDate) missing.push('bill-date');
  }
  if (Number(payment.paidAmount) > 0) {
    if (rules.referenceRequired) {
      const paid = instalments.filter((item) => Number(item.amount) > 0);
      // Payments from before instalments were kept carry their one reference themselves.
      const lacking = paid.length
        ? paid.some((item) => item.mode !== 'Cash' && !item.transactionReference?.trim() && !item.chequeNumber?.trim())
        : !payment.transactionReference?.trim();
      if (lacking) missing.push('reference');
    }
    if (rules.proofRequired && !hasPaymentProof(payment)) missing.push('proof');
  }
  return missing;
}

/** Since when it has been missing: the day the bill came in, or the payment was made, whichever is first and applies. */
export function missingSince(payment: PaymentObligation, kinds: readonly MissingKind[]): string {
  const dates = [
    kinds.some((kind) => kind.startsWith('bill-')) ? payment.billReceivedDate || payment.billDate : '',
    kinds.some((kind) => kind === 'reference' || kind === 'proof') ? payment.paymentDate : '',
  ].filter((date): date is string => Boolean(date));
  return dates.length ? dates.map((date) => date.slice(0, 10)).sort()[0] : '';
}

export const daysMissing = (since: string, today: string) => (since ? Math.max(0, daysBetween(since, today)) : null);
