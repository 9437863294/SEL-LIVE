'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useAuth } from '@/components/auth/AuthProvider';
import { loadWorkingCalendar, type PaymentObligation } from '@/lib/recurring-payments';
import { plannedCycles } from '@/lib/recurring-payments-analytics';
import { makeIsWorkingDay } from '@/lib/working-hours';
import { useBillSteps } from '../expenses/expense-data';
import { holderText as holderOf, placeOf, standingGroup, standingText, type PlacedPayment } from '../register/expense-place';
import { useMasters } from '../use-rp-data';
import { itemFromCycle, type DueItem } from './due-items';

/** The company's working days and holidays, for marking dates and for "last working day" due rules. */
export function useWorkingDays() {
  const [calendar, setCalendar] = useState<Awaited<ReturnType<typeof loadWorkingCalendar>> | null>(null);
  useEffect(() => {
    let current = true;
    loadWorkingCalendar()
      .then((loaded) => {
        if (current) setCalendar(loaded);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return useMemo(() => {
    const isWorkingDay = makeIsWorkingDay(calendar?.workingHours, calendar?.holidays);
    const holidays = new Map((calendar?.holidays ?? []).map((holiday) => [holiday.date, holiday.name]));
    return {
      isWorkingDay,
      holidayOn: (date: string) => holidays.get(date),
      /** A weekly day off. Only said when the working week is recorded; a guess is not shown as fact. */
      isDayOff: (date: string) => Boolean(calendar?.workingHours) && !holidays.has(date) && !isWorkingDay(new Date(`${date}T00:00:00`)),
    };
  }, [calendar]);
}

export type WorkingDays = ReturnType<typeof useWorkingDays>;

/**
 * The cycles masters will raise between two dates that have no payment yet. `payments` is the
 * untouched set (`all` from `useObligations`): a deleted or cancelled cycle has been dealt with.
 * `error` means the masters could not be read — the caller says so rather than showing none.
 */
export function usePlannedItems(payments: PaymentObligation[], from: string, to: string, isWorkingDay: WorkingDays['isWorkingDay']): { items: DueItem[]; loading: boolean; error: boolean } {
  const { rows: masters, loading, error } = useMasters();
  const items = useMemo(
    () => (to < from ? [] : plannedCycles(masters, payments, { from, to }, { isWorkingDay }).map(itemFromCycle)),
    [masters, payments, from, to, isWorkingDay],
  );
  return { items, loading, error };
}

/**
 * Whose payment it is, where it is — a step of its bill, or how far its request has got — and who has
 * it now, in the register's words.
 */
export function useWhoHolds() {
  const { users } = useAuth();
  const { steps } = useBillSteps();
  const names = useMemo(() => new Map(users.map((person) => [person.id, person.name])), [users]);
  const personName = useCallback((id?: string) => (id ? names.get(id) || 'Former user' : ''), [names]);
  return useMemo(() => {
    const say = (read: (payment: PlacedPayment) => string) => (payment?: PlacedPayment) => (payment ? read(payment) : 'Not raised yet');
    return {
      personName,
      /** "Bill Verification", "At finance", "Awaiting payment". */
      stepOf: say((payment) => standingText(payment, placeOf(payment, steps), steps)),
      /** The same, with every stage inside Daily Requisition as one: for totals. */
      groupOf: say((payment) => standingGroup(payment, placeOf(payment, steps), steps)),
      /** People, or the module that has it; blank once it is paid. */
      holderText: say((payment) => holderOf(payment, placeOf(payment, steps), personName)),
    };
  }, [personName, steps]);
}

export type WhoHolds = ReturnType<typeof useWhoHolds>;

/**
 * True while the page is being printed, so a list can lay out every row and not just the page of 50
 * on screen. Set synchronously: the browser takes its picture as soon as `beforeprint` returns.
 */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}
