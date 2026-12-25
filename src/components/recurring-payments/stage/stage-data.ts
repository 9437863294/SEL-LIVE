'use client';

/** What the step pages and the approval centre read, one hook per thing. */

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, onSnapshot } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { db } from '@/lib/firebase';
import {
  DEFAULT_RECURRING_WORKFLOW,
  loadWorkingCalendar,
  visibleObligations,
  type PaymentObligation,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import type { AccountHead, Department, Holiday, SubAccountHead, WorkingHours } from '@/lib/types';
import { fetchBillCheck } from '../bill-check-client';
import { subscribeVisibleObligations } from '../obligation-subscriptions';
import { earlierBillsOf } from './step-action';

/**
 * The obligations the signed-in person may see, live. A module user reads the whole register;
 * someone here only because a step names them reads only the obligations that name them (see
 * obligation-subscriptions.ts). Statuses are as stored — "Overdue" is not laid over them.
 */
export function useVisiblePayments() {
  const { user } = useAuth();
  const { canAccessModule, isLoading: authLoading } = useAuthorization();
  const moduleWide = canAccessModule('Recurring Payments');
  const organizationId = user?.organizationId || 'default';
  const userId = user?.id || '';
  const key = `${organizationId}::${userId}::${moduleWide}`;
  const [result, setResult] = useState<{ key: string; payments: PaymentObligation[]; error: boolean } | null>(null);
  useEffect(() => {
    if (authLoading) return;
    let refused = false;
    return subscribeVisibleObligations(
      { organizationId, userId, moduleWide },
      (rows) => setResult({ key, payments: visibleObligations(rows), error: refused }),
      () => {
        refused = true;
        setResult((previous) => ({ key, payments: previous?.key === key ? previous.payments : [], error: true }));
      },
    );
  }, [authLoading, key, moduleWide, organizationId, userId]);
  const current = !authLoading && result?.key === key ? result : null;
  return useMemo(
    () => ({ payments: current?.payments ?? [], loading: !current, error: current?.error ?? false, moduleWide, organizationId, userId }),
    [current, moduleWide, organizationId, userId],
  );
}

/**
 * The configured workflow and the working calendar an action is routed and timed by.
 *
 * Nothing may be routed on a guess, so unlike `useWorkflowSteps` this says when the steps are still
 * loading or were refused. Live, because a page left open would otherwise keep sending payments to
 * whoever was assigned when it was opened.
 */
export function useStepWorkflow() {
  const [workflow, setWorkflow] = useState<RecurringWorkflowStep[] | null>(null);
  const [error, setError] = useState(false);
  const [calendar, setCalendar] = useState<{ workingHours: WorkingHours | null; holidays: Holiday[] } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'workflows', 'recurring-payments-workflow'),
        (snapshot) => {
          const saved = snapshot.data()?.steps as RecurringWorkflowStep[] | undefined;
          setWorkflow(saved?.length ? saved : DEFAULT_RECURRING_WORKFLOW);
          setError(false);
        },
        () => setError(true),
      ),
    [],
  );
  useEffect(() => {
    let cancelled = false;
    // Resolves even when nothing is configured or readable; deadlines then run in calendar hours.
    void loadWorkingCalendar().then((loaded) => {
      if (!cancelled) setCalendar(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return { workflow, workingHours: calendar?.workingHours ?? null, holidays: calendar?.holidays ?? [], loading: !error && (!workflow || !calendar), error };
}

export interface ExpenseLists {
  departments: Department[];
  accountHeads: AccountHead[];
  subAccountHeads: SubAccountHead[];
  loading: boolean;
  error: boolean;
}

/**
 * The lists the "Create Expense Request" form offers, read only when that action is on the step.
 * They used to load with the queue on every step, and one refused read left the whole page empty.
 */
export function useExpenseLists(needed: boolean): ExpenseLists {
  const [lists, setLists] = useState<ExpenseLists>({ departments: [], accountHeads: [], subAccountHeads: [], loading: true, error: false });
  useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    Promise.all([getDocs(collection(db, 'departments')), getDocs(collection(db, 'accountHeads')), getDocs(collection(db, 'subAccountHeads'))])
      .then(([departments, heads, subHeads]) => {
        if (cancelled) return;
        setLists({
          departments: departments.docs.map((item) => ({ id: item.id, ...item.data() }) as Department),
          accountHeads: heads.docs.map((item) => ({ id: item.id, ...item.data() }) as AccountHead),
          subAccountHeads: subHeads.docs.map((item) => ({ id: item.id, ...item.data() }) as SubAccountHead),
          loading: false,
          error: false,
        });
      })
      .catch(() => {
        if (!cancelled) setLists((previous) => ({ ...previous, loading: false, error: true }));
      });
    return () => {
      cancelled = true;
    };
  }, [needed]);
  return lists;
}

export interface EarlierBills {
  bills: PaymentObligation[] | null;
  loading: boolean;
}

/**
 * The same master's earlier bills for one payment, newest first; null while they load, and when they
 * cannot be read. Somebody who works the step without the register gets them from the server, which
 * is where their "Submit Bill" comparison comes from too.
 */
export function useEarlierBills(payment: PaymentObligation, payments: PaymentObligation[], moduleWide: boolean): EarlierBills {
  const [fetched, setFetched] = useState<{ id: string; history: PaymentObligation[] | null } | null>(null);
  const fromServer = !moduleWide && Boolean(payment.masterId);
  const paymentId = payment.id;
  useEffect(() => {
    if (!fromServer) return;
    let cancelled = false;
    fetchBillCheck(paymentId, '')
      .then((result) => !cancelled && setFetched({ id: paymentId, history: result.history }))
      .catch(() => !cancelled && setFetched({ id: paymentId, history: null }));
    return () => {
      cancelled = true;
    };
  }, [fromServer, paymentId]);
  return useMemo(() => {
    const answer = fromServer ? (fetched?.id === paymentId ? fetched : null) : { history: payments };
    return { bills: answer?.history ? earlierBillsOf(payment, answer.history) : null, loading: !answer };
  }, [fetched, fromServer, payment, paymentId, payments]);
}

/** Names by user id, for showing who holds or signs a payment: the app's own user list, already loaded. */
export function usePeopleNames(): ReadonlyMap<string, string> {
  const { users } = useAuth();
  return useMemo(() => new Map(users.map((person) => [person.id, (person.name || person.email || '').trim()])), [users]);
}

/** "Asha Sample, R. Kumar", or how many people until their names are known. */
export function namesText(ids: string[], names: ReadonlyMap<string, string>): string {
  if (!ids.length) return '';
  const known = ids.map((id) => names.get(id) || '').filter(Boolean);
  const unknown = ids.length - known.length;
  if (!known.length) return ids.length === 1 ? '1 person' : `${ids.length} people`;
  return `${known.join(', ')}${unknown ? ` and ${unknown} more` : ''}`;
}

/** The clock, moved on once a minute, so "4 h left" does not go stale on an open page. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Changes the address in place: the view is kept on reload and by a shared link, with no round trip. */
export function setAddressParams(changes: Record<string, string | null>) {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}
