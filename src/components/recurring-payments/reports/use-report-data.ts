'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, collectionGroup, onSnapshot, query, where, type Query } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { db } from '@/lib/firebase';
import { loadWorkingCalendar, RP_COLLECTIONS, type PaymentTransaction } from '@/lib/recurring-payments';
import type { Holiday, WorkingHours } from '@/lib/types';
import type { RecurringVendor } from '../vendor-management';
import type { AutomationLog } from './automation-checks';

/**
 * Live data only the reports read, beside `use-rp-data.ts`: the payments made across every
 * obligation, the vendor register, the automation run history and the working calendar.
 */

interface Loaded<T> {
  rows: T[];
  loading: boolean;
  error: boolean;
}

function useRows<T extends { id: string }>(key: string, build: () => Query): Loaded<T> {
  // Tagged with the query it answers, so one organization's rows are never read as another's.
  const [result, setResult] = useState<{ key: string; rows: T[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        build(),
        (snapshot) => setResult({ key, rows: snapshot.docs.map((item) => ({ ...item.data(), id: item.id }) as T), error: false }),
        () => setResult({ key, rows: [], error: true }),
      ),
    // `key` names the query completely; `build` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const current = result?.key === key ? result : null;
  return useMemo(() => ({ rows: current?.rows ?? [], loading: !current, error: current?.error ?? false }), [current]);
}

const useOrganizationId = () => useAuth().user?.organizationId || 'default';

/**
 * One payment made. `source` is `Bank Balance` on one that came back from Expenses, and absent on one
 * recorded here by hand. `reversed` marks one taken back: entered by mistake, or its voucher bounced.
 */
export type PaymentMade = PaymentTransaction & { reversed?: boolean; source?: string };

/** Every payment recorded against any obligation of the organization. */
export function usePaymentsMade() {
  const organizationId = useOrganizationId();
  return useRows<PaymentMade>(`transactions::${organizationId}`, () =>
    query(collectionGroup(db, RP_COLLECTIONS.transactions), where('organizationId', '==', organizationId)));
}

export function useVendors() {
  const organizationId = useOrganizationId();
  return useRows<RecurringVendor>(`vendors::${organizationId}`, () =>
    query(collection(db, RP_COLLECTIONS.vendors), where('organizationId', '==', organizationId)));
}

/**
 * The automation's run history, newest last as stored. Older scheduled runs were logged once for all
 * organizations, under `all`, so both are read, and as two queries: rules that refuse the shared
 * ones would refuse a combined query whole and take the organization's own history with it.
 */
export function useAutomationLogs() {
  const organizationId = useOrganizationId();
  const forOrganization = (id: string) => () => query(collection(db, RP_COLLECTIONS.automationLogs), where('organizationId', '==', id));
  const own = useRows<AutomationLog>(`automation::${organizationId}`, forOrganization(organizationId));
  const shared = useRows<AutomationLog>('automation::all', forOrganization('all'));
  const rows = useMemo(() => [...own.rows, ...shared.rows], [own.rows, shared.rows]);
  return { rows, loading: own.loading || shared.loading, error: own.error };
}

export interface WorkingCalendar {
  workingHours: WorkingHours | null;
  holidays: Holiday[];
}

/** Company working hours and holidays; `null` until they load. */
export function useWorkingCalendar(): WorkingCalendar | null {
  const [calendar, setCalendar] = useState<WorkingCalendar | null>(null);
  useEffect(() => {
    let live = true;
    // Never rejects: with no calendar set up it answers with none, and hours are clock hours.
    void loadWorkingCalendar().then((loaded) => live && setCalendar(loaded));
    return () => {
      live = false;
    };
  }, []);
  return calendar;
}
