'use client';

import { useEffect, useMemo, useState } from 'react';
import { collection, collectionGroup, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, type ApprovalRule, type PaymentTransaction } from '@/lib/recurring-payments';

/**
 * The organization's documents of one collection, live: approval rules, categories, vendors, and the
 * instalments kept under every payment. `error` is kept apart from "no rows", so a refused read
 * never looks like an empty list. Obligations and masters have their own hooks in `use-rp-data.ts`.
 */
function useOrganizationDocs<T extends { id: string }>(name: string, group = false) {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const key = `${name}::${organizationId}`;
  const [result, setResult] = useState<{ key: string; rows: T[]; error: boolean } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        query(group ? collectionGroup(db, name) : collection(db, name), where('organizationId', '==', organizationId)),
        (snapshot) => setResult({ key, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as T), error: false }),
        () => setResult({ key, rows: [], error: true }),
      ),
    [name, group, organizationId, key],
  );
  const current = result?.key === key ? result : null;
  return useMemo(() => ({ rows: current?.rows ?? [], loading: !current, error: current?.error ?? false }), [current]);
}

export const useApprovalRules = () => useOrganizationDocs<ApprovalRule>(RP_COLLECTIONS.approvalRules);

export interface RpCategoryRecord {
  id: string;
  name?: string;
  active?: boolean;
  billRequired?: boolean;
  paymentProofRequired?: boolean;
}
export const useCategoryRecords = () => useOrganizationDocs<RpCategoryRecord>(RP_COLLECTIONS.categories);

export interface RpVendorRecord {
  id: string;
  name?: string;
  pan?: string;
  gstin?: string;
  status?: string;
}
export const useVendorRecords = () => useOrganizationDocs<RpVendorRecord>(RP_COLLECTIONS.vendors);

/** `reversed` marks an instalment removed as wrongly recorded; it counts in nothing. */
export type RpInstalment = PaymentTransaction & { reversed?: boolean };

/** Every instalment recorded in the organization, without the reversed ones. */
export function useInstalments() {
  const { rows: all, loading, error } = useOrganizationDocs<RpInstalment>(RP_COLLECTIONS.transactions, true);
  const rows = useMemo(() => all.filter((item) => item.reversed !== true), [all]);
  return { rows, loading, error };
}

export type RpMasterTax = { id: string; tdsApplicable?: boolean; gstApplicable?: boolean };
/** Every master, archived ones included: a payment made under one still answers to its tax settings. */
export const useMasterTaxFlags = () => useOrganizationDocs<RpMasterTax>(RP_COLLECTIONS.masters);
