'use client';

import { auth } from './firebase';
import type { ExpenseDetails } from './recurring-payments-expense';

/** The browser's side of `/api/recurring-payments/expenses`. */

export type SendOutcome =
  | { ok: true; paymentId: string; requestNo: string; already?: boolean }
  | { ok: false; paymentId: string; title: string; reason: string; missing?: string[]; duplicateOf?: string; waiting?: boolean };

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const response = await fetch('/api/recurring-payments/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof answer?.error === 'string' ? answer.error : `Expenses could not be reached (${response.status}).`);
  return answer as T;
}

/** Raises the expense requests. `details` are used only when one payment is sent. */
export const sendPaymentsToExpenses = async (paymentIds: string[], options: { details?: Partial<ExpenseDetails>; allowDuplicate?: boolean; auto?: boolean } = {}) =>
  (await call<{ outcomes: SendOutcome[] }>({ action: 'send', paymentIds, ...options })).outcomes;

export const linkPaymentToRequest = async (paymentId: string, requestNo: string) => (await call<{ outcomes: SendOutcome[] }>({ action: 'link', paymentId, requestNo })).outcomes[0];
export const unlinkPaymentRequest = async (paymentId: string) => (await call<{ outcomes: SendOutcome[] }>({ action: 'unlink', paymentId })).outcomes[0];

/**
 * Asks the server to read back how these stand: whether anything changed, or `null` when it could not
 * be read. Never throws: the scheduled check catches what this misses.
 */
export async function refreshExpensePayments(target: { paymentIds?: string[]; requestNos?: string[] }): Promise<boolean | null> {
  if (!target.paymentIds?.length && !target.requestNos?.length) return false;
  try {
    return (await call<{ changed: number }>({ action: 'sync', ...target })).changed > 0;
  } catch (error) {
    console.warn('[recurring-payments] Could not refresh the linked payments:', error);
    return null;
  }
}

/**
 * Sends a payment whose last step has just been done. `null` when the organization does not send them
 * automatically: it waits for somebody under Expense requests.
 *
 * Never throws: the step is already saved, the payment waits under Expense requests with the reason,
 * and the scheduled check tries again.
 */
export async function handOffToExpenses(paymentId: string): Promise<SendOutcome | null> {
  try {
    const outcome = (await sendPaymentsToExpenses([paymentId], { auto: true }))[0];
    return !outcome || (!outcome.ok && outcome.waiting) ? null : outcome;
  } catch (error) {
    return { ok: false, paymentId, title: '', reason: error instanceof Error ? error.message : 'Expenses could not be reached.' };
  }
}
