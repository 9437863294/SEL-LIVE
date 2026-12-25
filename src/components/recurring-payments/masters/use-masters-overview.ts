'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { loadWorkingCalendar, RP_COLLECTIONS, type ApprovalRule, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { monthlyCommitment } from '@/lib/recurring-payments-analytics';
import { makeIsWorkingDay } from '@/lib/working-hours';
import { useGlobalScopes } from '../use-global-scopes';
import { useMasters, useObligations, useRpSettings, useToday } from '../use-rp-data';
import type { ExpenseBooking } from './expense-booking';
import { masterFacts, type MasterFacts } from './master-utils';
import { useBookings } from './use-expense-booking';

/**
 * The organization's working-day test, so a "last working day" due date shown here matches the one
 * the nightly run writes. Monday to Friday until the calendar loads.
 */
export function useIsWorkingDay() {
  const [calendar, setCalendar] = useState<Awaited<ReturnType<typeof loadWorkingCalendar>> | null>(null);
  useEffect(() => {
    let active = true;
    loadWorkingCalendar().then((value) => active && setCalendar(value)).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return useMemo(() => makeIsWorkingDay(calendar?.workingHours, calendar?.holidays), [calendar]);
}

/** The organization's approval rules, live. */
export function useApprovalRules() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [rules, setRules] = useState<ApprovalRule[]>([]);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.approvalRules), where('organizationId', '==', organizationId)),
        (snapshot) => setRules(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as ApprovalRule)),
        () => undefined,
      ),
    [organizationId],
  );
  return rules;
}

/** One master with everything the register shows about it. */
export interface MasterRow extends MasterFacts {
  id: string;
  master: RecurringPaymentMaster;
  /** What it costs in an average month, whatever its billing frequency. */
  monthlyCost: number;
  ownerName: string;
  /** What its bills would be booked to in Expenses; null until the settings load. */
  booking: ExpenseBooking | null;
  bookedDepartment: string;
  /** Why the bills of an active master could not be sent to Expenses; null when they could, or it is not active. */
  sendIssue: string | null;
}

const NO_PAYMENTS: PaymentObligation[] = [];

/** Every master that is not archived, with its standing worked out from its payments. */
export function useMastersOverview() {
  const { user, users } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const { today } = useToday();
  const isWorkingDay = useIsWorkingDay();
  const { rows: masters, loading: mastersLoading, error: mastersError } = useMasters();
  const { rows: payments, all, loading: paymentsLoading, error: paymentsError } = useObligations();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { projects, departments } = useGlobalScopes();
  const { bookings, facts, issueOf } = useBookings(masters, settingsLoading ? null : settings.expense, departments);

  // Built once: a per-master Set re-copied every payment id for every master.
  const generatedIds = useMemo(() => new Set(all.map((payment) => payment.id)), [all]);
  const byMaster = useMemo(() => {
    const groups = new Map<string, PaymentObligation[]>();
    for (const payment of payments) {
      if (!payment.masterId) continue;
      const group = groups.get(payment.masterId);
      if (group) group.push(payment);
      else groups.set(payment.masterId, [payment]);
    }
    return groups;
  }, [payments]);
  const names = useMemo(() => new Map(users.map((item) => [item.id, item.name])), [users]);

  const rows = useMemo<MasterRow[]>(
    () =>
      masters.map((master) => ({
        ...masterFacts(master, { organizationId, payments: byMaster.get(master.id) ?? NO_PAYMENTS, generatedIds, today, isWorkingDay }),
        // Without the payments every cycle would read as missing.
        ...(paymentsError ? { issue: null, missing: [], nextDue: null } : {}),
        id: master.id,
        master,
        monthlyCost: monthlyCommitment(master),
        ownerName: (master.assignedTo && names.get(master.assignedTo)) || master.assignedToName || '',
        booking: bookings.get(master.id) ?? null,
        bookedDepartment: facts.names.get(bookings.get(master.id)?.departmentId ?? '') ?? '',
        sendIssue: master.status === 'Active' ? issueOf(master.id) : null,
      })),
    [masters, byMaster, generatedIds, today, isWorkingDay, organizationId, names, paymentsError, bookings, facts, issueOf],
  );

  return {
    rows,
    masters,
    projects,
    departments,
    generatedIds,
    today,
    loading: mastersLoading || paymentsLoading,
    error: mastersError || paymentsError,
    /** Payments could not be read, so "missing a cycle" cannot be judged. */
    paymentsError,
  };
}
