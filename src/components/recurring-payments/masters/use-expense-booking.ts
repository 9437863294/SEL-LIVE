'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { RecurringExpenseSettings, RecurringPaymentMaster } from '@/lib/recurring-payments';
import type { AccountHead, Department, SubAccountHead } from '@/lib/types';
import { bookingOf, sendIssue, sendProblems, type DepartmentFacts, type ExpenseBooking } from './expense-booking';

/** Expenses' heads and sub-heads of account, live. `error` is kept apart from an empty list. */
export function useAccountHeads() {
  const [heads, setHeads] = useState<AccountHead[] | null>(null);
  const [subHeads, setSubHeads] = useState<SubAccountHead[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const failed = () => {
      setError(true);
      setHeads((current) => current ?? []);
      setSubHeads((current) => current ?? []);
    };
    const stops = [
      onSnapshot(collection(db, 'accountHeads'), (snapshot) => setHeads(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as AccountHead)), failed),
      onSnapshot(collection(db, 'subAccountHeads'), (snapshot) => setSubHeads(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as SubAccountHead)), failed),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
  return useMemo(() => ({ heads: heads ?? [], subHeads: subHeads ?? [], loading: !heads || !subHeads, error }), [heads, subHeads, error]);
}

/**
 * Whether each of these departments has a serial number in Expenses; no request number can be given
 * without one. Read one document at a time, which is all the security rules allow. A department not
 * read yet, or refused, is absent rather than "none".
 */
function useDepartmentSeries(departmentIds: readonly string[]): ReadonlyMap<string, boolean> {
  const [known, setKnown] = useState<ReadonlyMap<string, boolean>>(new Map());
  const wanted = [...new Set(departmentIds.filter(Boolean))].sort().join('|');
  useEffect(() => {
    if (!wanted) return;
    const stops = wanted.split('|').map((id) =>
      onSnapshot(
        doc(db, 'departmentSerialConfigs', id),
        (snapshot) => setKnown((current) => (current.get(id) === snapshot.exists() ? current : new Map(current).set(id, snapshot.exists()))),
        () => undefined,
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [wanted]);
  return known;
}

/** Each master's booking in Expenses and what would stop its bills. Give `null` settings while they load. */
export function useBookings(masters: readonly RecurringPaymentMaster[], settings: RecurringExpenseSettings | null, departments: readonly Department[]) {
  const bookings = useMemo(
    () => new Map<string, ExpenseBooking>(settings ? masters.map((master) => [master.id, bookingOf(master, settings)]) : []),
    [masters, settings],
  );
  const departmentIds = useMemo(() => [...[...bookings.values()].map((booking) => booking.departmentId), settings?.departmentId ?? ''], [bookings, settings]);
  const hasSeries = useDepartmentSeries(departmentIds);
  const facts = useMemo<DepartmentFacts>(() => ({ names: new Map(departments.map((item) => [item.id, item.name])), hasSeries }), [departments, hasSeries]);
  const problemsOf = useCallback(
    (masterId: string) => {
      const booking = bookings.get(masterId);
      return booking ? sendProblems(booking, facts) : [];
    },
    [bookings, facts],
  );
  const issueOf = useCallback(
    (masterId: string) => {
      const booking = bookings.get(masterId);
      return booking ? sendIssue(booking, facts) : null;
    },
    [bookings, facts],
  );
  return { bookings, facts, problemsOf, issueOf };
}
