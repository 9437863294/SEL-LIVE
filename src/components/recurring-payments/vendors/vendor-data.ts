'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, isOpenObligation, maskAccount, outstandingAmountOf, visibleObligations, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { financialYearOf, isVoided, plannedCycles } from '@/lib/recurring-payments-analytics';
import type { ObligationRow } from '../use-rp-data';
import { cleanCode, vendorNameKey, vendorResolver, type RecurringVendor } from './vendor-rules';

/** The organization's vendors, live. `error` is a refused or failed read, never "no vendors". */
export function useVendors() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [result, setResult] = useState<{ organizationId: string; rows: RecurringVendor[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.vendors), where('organizationId', '==', organizationId)),
        (snapshot) => setResult({ organizationId, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as RecurringVendor), error: false }),
        () => setResult({ organizationId, rows: [], error: true }),
      ),
    [organizationId],
  );
  const current = result?.organizationId === organizationId ? result : null;
  return useMemo(() => ({ rows: current?.rows ?? [], loading: !current, error: current?.error ?? false }), [current]);
}

/* ── saving ─────────────────────────────────────────────────────────────────────────────────── */

export type BankSnapshot = Pick<RecurringVendor, 'bankName' | 'maskedAccountNumber' | 'ifsc'>;

/**
 * The bank details as they are stored: only the last four digits of the account number are kept.
 *
 * Normalised the same way on both sides of a comparison, so an untouched legacy value (a full account
 * number, a lower-case IFSC) doesn't read as a banking change and fire a false alert when re-saved.
 */
export function bankSnapshot(vendor: Partial<RecurringVendor>): BankSnapshot {
  return {
    bankName: vendor.bankName?.trim() || '',
    maskedAccountNumber: maskAccount(vendor.maskedAccountNumber?.replace(/\s/g, '')),
    ifsc: cleanCode(vendor.ifsc),
  };
}

/** A vendor as typed, made ready to check and store: trimmed, codes upper-cased, account masked. */
export const normalizeVendor = (vendor: Partial<RecurringVendor>): Partial<RecurringVendor> => ({
  ...vendor,
  name: vendor.name?.trim() || '',
  gstin: cleanCode(vendor.gstin),
  pan: cleanCode(vendor.pan),
  ...bankSnapshot(vendor),
});

/** Digits and letters only, upper-cased — the comparable core of an account number however it was typed. */
const accountDigits = (value?: string) => (value || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

// Compared on the raw input, not the masked form: two different accounts can share a length and last
// four digits, and the same account re-typed at another length masks differently. A stored value that
// is already masked ('•') only retains its last four, so against one of those (or when the new value
// is itself a masked string) only the last four can be compared — a full number typed with different
// last four digits is a change; one with the same last four can't be told apart and is unchanged.
export function accountChanged(previous?: string, next?: string): boolean {
  const previousRaw = accountDigits(previous);
  const nextRaw = accountDigits(next);
  if ((previous || '').includes('•') || (next || '').includes('•')) return previousRaw.slice(-4) !== nextRaw.slice(-4);
  return previousRaw !== nextRaw;
}

/* ── what refers to a vendor ────────────────────────────────────────────────────────────────── */

/** The masters and payments that carry a vendor name, exactly as stored. For a rename's warning. */
export async function loadNameUsage(organizationId: string, name: string): Promise<{ masters: RecurringPaymentMaster[]; payments: PaymentObligation[] }> {
  const carrying = (collectionName: string) => getDocs(query(collection(db, collectionName), where('organizationId', '==', organizationId), where('vendorName', '==', name)));
  const [masters, payments] = await Promise.all([carrying(RP_COLLECTIONS.masters), carrying(RP_COLLECTIONS.payments)]);
  return {
    masters: masters.docs.map((item) => ({ id: item.id, ...item.data() }) as RecurringPaymentMaster).filter((master) => !master.deleted),
    payments: visibleObligations(payments.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentObligation)),
  };
}

/* ── figures ────────────────────────────────────────────────────────────────────────────────── */

export interface VendorFigures {
  payments: number;
  masters: number;
  activeMasters: number;
  paidThisYear: number;
  outstanding: number;
  overdue: number;
  overdueCount: number;
  /** The next open payment due today or later, else the next cycle an active master will raise. */
  nextDue: string;
}

const NO_FIGURES: VendorFigures = { payments: 0, masters: 0, activeMasters: 0, paidThisYear: 0, outstanding: 0, overdue: 0, overdueCount: 0, nextDue: '' };

/** Money paid in a financial year, by the date of a payment's latest instalment. TDS is not in it. */
export const paidInYear = (payment: PaymentObligation, financialYear: string) =>
  !isVoided(payment) && payment.paymentDate && financialYearOf(payment.paymentDate.slice(0, 10)) === financialYear ? Number(payment.paidAmount || 0) : 0;

/** Each vendor's figures, and the names on masters and payments that belong to no vendor. */
export function vendorFigures(vendors: RecurringVendor[], payments: ObligationRow[], allPayments: PaymentObligation[], masters: RecurringPaymentMaster[], today: string) {
  const resolve = vendorResolver(vendors);
  const financialYear = financialYearOf(today);
  const byVendor = new Map<string, VendorFigures>();
  const unknown = new Map<string, { name: string; masters: number; payments: number; outstanding: number }>();
  const figuresOf = (name?: string) => {
    const vendor = resolve(name);
    if (vendor) {
      if (!byVendor.has(vendor.id)) byVendor.set(vendor.id, { ...NO_FIGURES });
      return byVendor.get(vendor.id)!;
    }
    return null;
  };
  const unknownOf = (name?: string) => {
    const key = vendorNameKey(name);
    if (!key) return null;
    if (!unknown.has(key)) unknown.set(key, { name: name!.trim(), masters: 0, payments: 0, outstanding: 0 });
    return unknown.get(key)!;
  };

  for (const master of masters) {
    const figures = figuresOf(master.vendorName);
    if (figures) {
      figures.masters += 1;
      if (master.status === 'Active') figures.activeMasters += 1;
    } else {
      const other = unknownOf(master.vendorName);
      if (other) other.masters += 1;
    }
  }
  for (const payment of payments) {
    const owed = isOpenObligation(payment) ? outstandingAmountOf(payment) : 0;
    const figures = figuresOf(payment.vendorName);
    if (!figures) {
      const other = unknownOf(payment.vendorName);
      if (other) { other.payments += 1; other.outstanding += owed; }
      continue;
    }
    figures.payments += 1;
    figures.paidThisYear += paidInYear(payment, financialYear);
    figures.outstanding += owed;
    if (payment.status === 'Overdue') {
      figures.overdue += owed;
      figures.overdueCount += 1;
    }
    if (isOpenObligation(payment) && payment.dueDate >= today && (!figures.nextDue || payment.dueDate < figures.nextDue)) figures.nextDue = payment.dueDate;
  }
  // Payments are raised only a cycle or so ahead, so most vendors have none open between two bills.
  const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  for (const cycle of plannedCycles(masters, allPayments, { from: today, to: nextYear })) {
    const figures = figuresOf(cycle.vendorName);
    if (figures && (!figures.nextDue || cycle.dueDate < figures.nextDue)) figures.nextDue = cycle.dueDate;
  }
  return { byVendor, figuresFor: (id: string) => byVendor.get(id) ?? NO_FIGURES, unknown: [...unknown.values()].sort((a, b) => b.outstanding - a.outstanding || b.payments - a.payments) };
}
