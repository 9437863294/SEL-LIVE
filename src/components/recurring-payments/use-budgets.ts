'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { db } from '@/lib/firebase';
import { DEFAULT_PAYMENT_CATEGORIES, RP_COLLECTIONS } from '@/lib/recurring-payments';
import { logRecurringActivity, type RecurringActivityActor } from '@/lib/recurring-payments-activity';
import { budgetDocId, budgetTotal, readBudgetBook, type BudgetBook, type BudgetLine } from '@/lib/recurring-payments-budgets';
import { offeredCategoryNames } from './register/register-model';

/**
 * The organization's budgets, live. One document for every year, beside the module's settings, whose
 * rule lets holders of Settings › Edit write it and everyone signed in read it.
 *
 * It deliberately carries no `organizationId`: the nightly job reads every document of that
 * collection and takes the ones that name an organization as that organization's settings.
 */
export function useBudgets() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  // Tagged with the organization it answers for, as in use-rp-data.ts.
  const [result, setResult] = useState<{ key: string; book: BudgetBook; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, budgetDocId(organizationId)),
        (snapshot) => setResult({ key: organizationId, book: readBudgetBook(snapshot.data()), error: false }),
        () => setResult({ key: organizationId, book: readBudgetBook(undefined), error: true }),
      ),
    [organizationId],
  );
  const current = result?.key === organizationId ? result : null;
  return useMemo(() => ({ book: current?.book ?? readBudgetBook(undefined), loading: !current, error: current?.error ?? false }), [current]);
}

/** The categories a payment can be given: the built-in ones and the organization's own active ones. */
export function useCategoryNames(): string[] {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [own, setOwn] = useState<Array<{ name?: string; active?: boolean }>>([]);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.categories), where('organizationId', '==', organizationId)),
        (snapshot) => setOwn(snapshot.docs.map((item) => item.data())),
        // Without them the built-in ones and those in use still show.
        (error) => console.warn('Payment categories could not be loaded', error),
      ),
    [organizationId],
  );
  return useMemo(() => offeredCategoryNames(DEFAULT_PAYMENT_CATEGORIES, own), [own]);
}

/** Replaces one year's budgets and the warning level; the other years are left as they are. */
export async function saveBudgetYear(input: {
  organizationId: string;
  actor: RecurringActivityActor;
  financialYear: string;
  lines: BudgetLine[];
  warningPercent: number;
}): Promise<void> {
  const { organizationId, actor, financialYear, lines, warningPercent } = input;
  const id = budgetDocId(organizationId);
  // `merge` keeps the other years; `lines` is an array, so this year's is replaced whole.
  await setDoc(
    doc(db, RP_COLLECTIONS.settings, id),
    { warningPercent, years: { [financialYear]: { lines } }, updatedAt: serverTimestamp(), updatedBy: actor.id, updatedByName: actor.name || '' },
    { merge: true },
  );
  logRecurringActivity(actor, 'Update Budgets', { financialYear, categories: lines.length, total: budgetTotal(lines), warningPercent }, { recordId: id, recordRef: `Budgets FY ${financialYear}` });
}
