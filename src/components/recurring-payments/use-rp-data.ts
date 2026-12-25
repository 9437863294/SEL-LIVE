'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { db } from '@/lib/firebase';
import {
  DEFAULT_RECURRING_WORKFLOW,
  RP_COLLECTIONS,
  effectiveStatus,
  mergeRecurringPaymentSettings,
  recurringDateOnly,
  visibleObligations,
  type PaymentObligation,
  type RecurringPaymentMaster,
  type RecurringPaymentSettings,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';

/**
 * The module's live data, one hook per collection, so a screen states what it reads instead of
 * wiring its own listener. `error` is kept apart from "no rows": a refused read must never look like
 * an empty register.
 */

interface Loaded<T> {
  rows: T[];
  loading: boolean;
  error: boolean;
}

function useOrganizationRows<T extends { id: string }>(collectionName: string): Loaded<T> {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const key = `${collectionName}::${organizationId}`;
  // Tagged with the query it answers, so a previous organization's rows are never read as this one's.
  const [result, setResult] = useState<{ key: string; rows: T[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, collectionName), where('organizationId', '==', organizationId)),
        (snapshot) => setResult({ key, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as T), error: false }),
        () => setResult({ key, rows: [], error: true }),
      ),
    [collectionName, organizationId, key],
  );
  const current = result?.key === key ? result : null;
  return useMemo(() => ({ rows: current?.rows ?? [], loading: !current, error: current?.error ?? false }), [current]);
}

export interface ObligationRow extends PaymentObligation {
  /** The stored status, before "Overdue" is laid over it. Use it for what may be done to a payment. */
  rawStatus: PaymentObligation['status'];
}

/**
 * Every obligation of the organization, live. `rows` leaves out deleted ones and reads late ones as
 * Overdue; `all` is the untouched set, which `plannedCycles` needs.
 */
export function useObligations() {
  const { rows: all, loading, error } = useOrganizationRows<PaymentObligation>(RP_COLLECTIONS.payments);
  const rows = useMemo<ObligationRow[]>(
    () => visibleObligations(all).map((payment) => ({ ...payment, rawStatus: payment.status, status: effectiveStatus(payment) })),
    [all],
  );
  return { rows, all, loading, error };
}

/** The organization's recurring masters, live, without the deleted ones. */
export function useMasters() {
  const { rows: all, loading, error } = useOrganizationRows<RecurringPaymentMaster>(RP_COLLECTIONS.masters);
  const rows = useMemo(() => all.filter((master) => master.deleted !== true), [all]);
  return { rows, loading, error };
}

export function useRpSettings() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [settings, setSettings] = useState<RecurringPaymentSettings>(() => mergeRecurringPaymentSettings(undefined, organizationId));
  const [loading, setLoading] = useState(true);
  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, organizationId.replace(/[^a-zA-Z0-9_-]/g, '_')),
        (snapshot) => {
          setSettings(mergeRecurringPaymentSettings(snapshot.data() as Partial<RecurringPaymentSettings> | undefined, organizationId));
          setLoading(false);
        },
        () => setLoading(false),
      ),
    [organizationId],
  );
  return { settings, loading };
}

/** The configured workflow steps; the default ones until they load, or if they cannot be read. */
export function useWorkflowSteps() {
  const [steps, setSteps] = useState<RecurringWorkflowStep[]>(DEFAULT_RECURRING_WORKFLOW);
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'workflows', 'recurring-payments-workflow'),
        (snapshot) => {
          const saved = snapshot.data()?.steps as RecurringWorkflowStep[] | undefined;
          if (saved?.length) setSteps(saved);
        },
        (error) => console.warn('Recurring payments workflow could not be loaded', error),
      ),
    [],
  );
  return steps;
}

/**
 * Today as `YYYY-MM-DD`, read once rather than on every render so a re-render across midnight cannot
 * move half the figures; `refresh` reads the clock again.
 */
export function useToday() {
  const [today, setToday] = useState(() => recurringDateOnly(new Date()));
  const refresh = useCallback(() => setToday(recurringDateOnly(new Date())), []);
  return { today, refresh };
}
