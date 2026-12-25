'use client';

/** What the Expense Requests page and the send dialogs read. */

import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where, type QueryConstraint } from 'firebase/firestore';
import { useAuthorization } from '@/hooks/useAuthorization';
import { db } from '@/lib/firebase';
import { DEFAULT_RECURRING_WORKFLOW, RP_COLLECTIONS, savedBillSteps, type PaymentObligation, type RecurringPaymentMaster, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import type { AccountHead, Department, ExpenseRequest, Project, SubAccountHead } from '@/lib/types';

/** Who may send bills to Expenses, correct what a request says, and link or unlink one. The server asks the same. */
export function useMaySend(): boolean {
  const { can } = useAuthorization();
  return can('Submit', 'Recurring Payments.Payments') || can('Record Payment', 'Recurring Payments.Payment Processing') || can('Record Payment', 'Recurring Payments.Payments');
}

/**
 * The bill's steps, and whether they have loaded. `useWorkflowSteps` shows the default ones until
 * then, and against those a bill at one of the organization's own steps reads as finished.
 */
export function useBillSteps(): { steps: RecurringWorkflowStep[]; loading: boolean; error: boolean } {
  const [answer, setAnswer] = useState<{ steps: RecurringWorkflowStep[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'workflows', 'recurring-payments-workflow'),
        (snapshot) => setAnswer({ steps: savedBillSteps(snapshot.data()?.steps as RecurringWorkflowStep[] | undefined), error: false }),
        () => setAnswer({ steps: DEFAULT_RECURRING_WORKFLOW, error: true }),
      ),
    [],
  );
  return { steps: answer?.steps ?? DEFAULT_RECURRING_WORKFLOW, loading: !answer, error: answer?.error ?? false };
}

/* ── what a request is filled from ──────────────────────────────────────────────────────────── */

export interface RequestLists {
  departments: Department[];
  projects: Project[];
  accountHeads: AccountHead[];
  subAccountHeads: SubAccountHead[];
}

const LISTS_KEPT_MS = 5 * 60_000;
let keptLists: { at: number; lists: Promise<RequestLists> } | null = null;

const rowsOf = async <T extends { id: string }>(name: string) => (await getDocs(collection(db, name))).docs.map((item) => ({ ...item.data(), id: item.id }) as T);

/** The lists of the form, kept for a few minutes: bills are sent one after another. */
export function loadRequestLists(): Promise<RequestLists> {
  if (keptLists && Date.now() - keptLists.at < LISTS_KEPT_MS) return keptLists.lists;
  const lists = Promise.all([rowsOf<Department>('departments'), rowsOf<Project>('projects'), rowsOf<AccountHead>('accountHeads'), rowsOf<SubAccountHead>('subAccountHeads')]).then(
    ([departments, projects, accountHeads, subAccountHeads]) => ({ departments, projects, accountHeads, subAccountHeads }),
  );
  keptLists = { at: Date.now(), lists };
  // A failed read is not kept, or every later opening would fail with it.
  lists.catch(() => {
    if (keptLists?.lists === lists) keptLists = null;
  });
  return lists;
}

/** The masters of these payments by id. One that cannot be read is left out, and what it would have filled is asked for. */
export async function loadMasters(payments: readonly PaymentObligation[]): Promise<Map<string, RecurringPaymentMaster>> {
  const ids = [...new Set(payments.map((payment) => payment.masterId).filter(Boolean))];
  const found = await Promise.all(
    ids.map((id) =>
      getDoc(doc(db, RP_COLLECTIONS.masters, id)).then(
        (item) => (item.exists() ? ({ ...item.data(), id }) as RecurringPaymentMaster : null),
        () => null,
      ),
    ),
  );
  return new Map(found.flatMap((master) => (master ? [[master.id, master] as const] : [])));
}

/** Whether a request is still in Expenses. Read as "yes" when it cannot be asked: the server decides in the end. */
export const requestExists = (requestId: string) => getDoc(doc(db, 'expenseRequests', requestId)).then((item) => item.exists(), () => true);

/* ── requests already in Expenses ───────────────────────────────────────────────────────────── */

const VENDOR_LIMIT = 400;
const SEARCH_LIMIT = 100;
/** Firestore's limit on the values of an `in` filter. */
const IN_LIMIT = 30;
const PREFIX_END = '\uf8ff';

async function requestsWhere(max: number, ...filters: QueryConstraint[]): Promise<{ rows: ExpenseRequest[]; cut: boolean }> {
  const found = await getDocs(query(collection(db, 'expenseRequests'), ...filters, limit(max)));
  return { rows: found.docs.map((item) => ({ ...(item.data() as ExpenseRequest), id: item.id })), cut: found.size === max };
}

/**
 * Requests that could carry this bill. Without a search: the vendor's own, and any with the bill's
 * number. With one: those whose number or party starts with it. Newest first; `cut` when there were
 * more than are read at once.
 */
export async function findExpenseRequests(payment: Pick<PaymentObligation, 'vendorName' | 'billNumber'>, search: string): Promise<{ rows: ExpenseRequest[]; cut: boolean }> {
  // Expenses keeps numbers and parties in capitals.
  const term = search.trim().toUpperCase();
  const vendor = (payment.vendorName ?? '').trim().toUpperCase();
  const bill = (payment.billNumber ?? '').trim();
  const answers = await Promise.all(
    term
      ? ['requestNo', 'partyName'].map((field) => requestsWhere(SEARCH_LIMIT, where(field, '>=', term), where(field, '<=', `${term}${PREFIX_END}`)))
      : [
          ...(vendor ? [requestsWhere(VENDOR_LIMIT, where('partyName', '==', vendor))] : []),
          ...(bill ? [requestsWhere(SEARCH_LIMIT, where('statutory.invoiceNo', '==', bill))] : []),
        ],
  );
  const byId = new Map(answers.flatMap(({ rows }) => rows).map((row) => [row.id, row]));
  return {
    rows: [...byId.values()].filter((row) => row.requestNo).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    cut: answers.some((answer) => answer.cut),
  };
}

/** The other payment each request number is linked to, by title; `null` when that cannot be read. */
export async function paymentsByRequestNo(numbers: readonly string[], exceptPaymentId: string): Promise<Map<string, string> | null> {
  const wanted = [...new Set(numbers.filter(Boolean))];
  const chunks = Array.from({ length: Math.ceil(wanted.length / IN_LIMIT) }, (_, at) => wanted.slice(at * IN_LIMIT, (at + 1) * IN_LIMIT));
  try {
    const found = await Promise.all(chunks.map((chunk) => getDocs(query(collection(db, RP_COLLECTIONS.payments), where('expenseRequestNo', 'in', chunk)))));
    return new Map(
      found
        .flatMap((snapshot) => snapshot.docs)
        .filter((item) => item.id !== exceptPaymentId && item.data().deleted !== true)
        .map((item) => [String(item.data().expenseRequestNo).trim(), String(item.data().title ?? 'another payment')]),
    );
  } catch {
    return null;
  }
}
