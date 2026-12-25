'use client';

import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { currency, RP_COLLECTIONS, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import type { User } from '@/lib/types';

/**
 * The extra fields a category asks for (Categories › a category › Dynamic fields): a policy number
 * for insurance, a loan account for an EMI. The master form collects them into `categoryDetails`,
 * keyed by the field's id, and the master's page shows them.
 */
export interface CategoryField {
  id: string;
  label: string;
  type: 'Text' | 'Number' | 'Currency' | 'Date' | 'Dropdown' | 'Checkbox' | 'File upload' | 'User selector' | 'Vendor selector';
  required: boolean;
  options?: string[];
}

export interface CategoryRecord {
  id: string;
  name: string;
  active?: boolean;
  defaultFrequency?: string;
  amountType?: string;
  dynamicFields?: CategoryField[];
}

/** The organization's own categories, live. */
export function useCategoryRecords() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.categories), where('organizationId', '==', organizationId)),
        (snapshot) => setCategories(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as CategoryRecord)),
        () => undefined,
      ),
    [organizationId],
  );
  return categories;
}

export const categoryFieldsOf = (categories: CategoryRecord[], name: string | undefined) =>
  (categories.find((category) => category.name === name)?.dynamicFields ?? []).filter((field) => field.id && field.label?.trim());

type DetailValue = NonNullable<RecurringPaymentMaster['categoryDetails']>[string];

/** A stored value in words; an empty string when nothing was entered. */
export function categoryValueText(field: CategoryField, value: DetailValue | undefined, users: User[]): string {
  if (field.type === 'Checkbox') return value === undefined ? '' : value ? 'Yes' : 'No';
  if (value === undefined || value === '') return '';
  if (field.type === 'Currency') return currency(Number(value));
  if (field.type === 'Date') return formatDay(String(value));
  if (field.type === 'User selector') return users.find((user) => user.id === value)?.name || 'Unknown person';
  return String(value);
}
