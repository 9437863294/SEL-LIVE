import type { PaymentObligation, PaymentStatus } from './recurring-payments';

/**
 * Reading a single obligation: is it visible, open, editable, overdue, and what is still owed.
 *
 * Dependency-free (types only), like the schedule and workflow modules beside it, so the report
 * arithmetic and its tests can use these without the Firestore client. Import them from
 * `recurring-payments.ts`, which re-exports everything here.
 */

/**
 * Drops soft-deleted obligations from a list. Firestore can't filter on a field that most existing
 * documents don't have at all, so this is applied client-side after the snapshot rather than as a
 * `where('deleted', '==', false)` — which would silently match nothing for every record written
 * before the flag existed.
 */
export function visibleObligations<T extends { deleted?: boolean }>(payments: T[]): T[] {
  return payments.filter((payment) => payment.deleted !== true);
}

/**
 * Statuses after which an obligation has nothing left to pay or chase: it can't fall Overdue, and
 * automation neither activates nor reminds on it. 'Rejected' belongs here because rejection ends the
 * workflow with no path back — reading it as Overdue left it in every overdue count permanently,
 * with no action anyone could take to clear it.
 */
export const CONCLUDED_PAYMENT_STATUSES: PaymentStatus[] = ['Paid', 'Paid Receipt Pending', 'Closed', 'Cancelled', 'Waived', 'Rejected'];

/**
 * Reads a payment as Overdue once its grace period has also elapsed. `overdueDate` is stamped onto
 * the obligation at generation from the master's grace period; obligations written before grace was
 * honored (and manual payments, which have no master) fall back to the due date itself.
 */
export function effectiveStatus(payment: PaymentObligation): PaymentStatus {
  if (!CONCLUDED_PAYMENT_STATUSES.includes(payment.status)) {
    const lastAcceptable = new Date(`${payment.overdueDate || payment.dueDate}T00:00:00`);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (lastAcceptable < today) return 'Overdue';
  }
  return payment.status;
}

/** Statuses at which an obligation's own fields may still be corrected in place. */
const EDITABLE_OBLIGATION_STATUSES: PaymentStatus[] = ['Draft', 'Scheduled', 'Generated', 'Awaiting Bill', 'Bill Received', 'Returned for Correction'];

/**
 * Whether an obligation is still open to direct field edits.
 *
 * Editing stops once the payment has been verified or approved: the amount, vendor and period are
 * what somebody signed off on, so changing them afterwards would leave an approval attached to
 * figures that no longer exist. Later corrections go through the workflow ("Return for Correction")
 * or through Cancel/Delete instead.
 *
 * Shared by the edit form's own lock and by every surface that offers an Edit action, so a user is
 * never handed an Edit button that leads to a form refusing to save — the two had already drifted
 * into separate status lists.
 */
export function isObligationEditable(payment: Pick<PaymentObligation, 'status' | 'deleted'>): boolean {
  return payment.deleted !== true && EDITABLE_OBLIGATION_STATUSES.includes(payment.status);
}

/** Whether an obligation still has money to pay or a workflow to chase (see `CONCLUDED_PAYMENT_STATUSES`). */
export function isOpenObligation(payment: Pick<PaymentObligation, 'status'>): boolean {
  return !CONCLUDED_PAYMENT_STATUSES.includes(payment.status);
}

/**
 * Whether a payment still has to enter the workflow's first step: raised, and not started.
 *
 * A bill with no current step is not enough. One that has *finished* its steps has none either — it is
 * approved, or already with Expenses — and starting it again would send it back to Bill Collection.
 */
export function isAwaitingFirstStep(payment: Pick<PaymentObligation, 'status' | 'deleted' | 'currentStepId' | 'workflowStatus' | 'dueDate' | 'expense' | 'expenseRequestNo'>): boolean {
  if (payment.deleted || payment.currentStepId || !payment.dueDate || !isOpenObligation(payment)) return false;
  // Saved without being submitted: it is submitted from its Edit page.
  if (payment.status === 'Draft') return false;
  return !['Completed', 'Rejected'].includes(payment.workflowStatus || '') && !payment.expense && !payment.expenseRequestNo;
}

/** What the obligation is expected to settle: the bill once one is received, the estimate before. */
export function obligationAmountOf(payment: Pick<PaymentObligation, 'billAmount' | 'expectedAmount'>): number {
  return Number(payment.billAmount || payment.expectedAmount || 0);
}

/**
 * What is still owed — the obligation amount less everything already settled against it (payments
 * plus TDS, deductions and adjustments, which is what `settledAmount` accumulates). Never negative,
 * so an overpaid row can't pull a total down. The same arithmetic the payment screens write back to
 * `outstandingAmount`; reports use this rather than gross amounts, so "open exposure" means open.
 */
export function outstandingAmountOf(payment: Pick<PaymentObligation, 'billAmount' | 'expectedAmount' | 'settledAmount' | 'paidAmount'>): number {
  return Math.max(0, obligationAmountOf(payment) - Number(payment.settledAmount || payment.paidAmount || 0));
}

/** `documentReferences` actions that count as proof of payment. */
export const PAYMENT_PROOF_ACTIONS = ['Record Payment', 'Close'];

/**
 * Whether an obligation carries proof of payment. Every screen that uploads a payment receipt also
 * appends a `documentReferences` entry under one of `PAYMENT_PROOF_ACTIONS`, so the register, detail
 * page and dashboard can all answer this from the obligation alone, without reading its
 * transactions subcollection row by row.
 */
export function hasPaymentProof(payment: Pick<PaymentObligation, 'documentReferences' | 'expense'>): boolean {
  // Paid through Expenses: the bank voucher on the requisition is the proof.
  if (payment.expense?.vouchers?.length || payment.expense?.manualPaid) return true;
  return (payment.documentReferences || []).some((document) => PAYMENT_PROOF_ACTIONS.includes(document.action));
}

/**
 * Matches a scope filter (a project/department/branch Select driven by a global scope list)
 * against a record that stores the scope both as an id and a denormalized name. Report filters
 * across this module inconsistently matched on name only in some views and id-or-name in others
 * — a scope entity renamed after a payment was generated would silently stop matching wherever
 * the name-only shortcut was used. Every report/filter should go through this instead of
 * re-deriving the comparison inline.
 */
export function matchesScopeFilter(
  filterValue: string,
  record: { id?: string; name?: string },
  entries: Array<{ id: string; name: string }>,
): boolean {
  if (!filterValue || filterValue === 'all') return true;
  if (record.id && record.id === filterValue) return true;
  const selected = entries.find(entry => entry.id === filterValue);
  return !!selected && !!record.name && record.name === selected.name;
}
