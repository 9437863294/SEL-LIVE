'use client';

import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { DEFAULT_PAYMENT_CATEGORIES, RP_COLLECTIONS } from '@/lib/recurring-payments';
import { isNamed, offeredCategories, splitByActive } from './register-model';

type NameLists = ReturnType<typeof splitByActive>;
const NONE: NameLists = { active: [], inactive: [] };

/** The vendors a payment form suggests and the categories it offers: the active ones only. */
export function useFormLists() {
  const { user } = useAuth();
  const { toast } = useToast();
  const organizationId = user?.organizationId || 'default';
  const [lists, setLists] = useState<{ ready: boolean; vendors: NameLists; categories: NameLists }>({ ready: false, vendors: NONE, categories: NONE });

  useEffect(() => {
    let live = true;
    const load = async (name: string) =>
      (await getDocs(query(collection(db, name), where('organizationId', '==', organizationId)))).docs.map((item) => item.data());
    Promise.all([load(RP_COLLECTIONS.vendors), load(RP_COLLECTIONS.categories)])
      .then(([vendors, categories]) => {
        if (!live) return;
        setLists({
          ready: true,
          // The two are switched off in different fields: a vendor's `status`, a category's `active`.
          vendors: splitByActive(vendors.map((item) => ({ name: item.name, active: item.status !== 'Inactive' }))),
          categories: splitByActive(categories.map((item) => ({ name: item.name, active: item.active !== false }))),
        });
      })
      .catch(() => {
        if (!live) return;
        setLists({ ready: true, vendors: NONE, categories: NONE });
        toast({ title: 'Vendors and categories could not be loaded', description: 'Refresh the page to try again.', variant: 'destructive' });
      });
    return () => { live = false; };
  }, [organizationId, toast]);

  return {
    vendors: lists.vendors.active,
    isInactiveVendor: (name: string) => isNamed(lists.vendors.inactive, name),
    /** Until the list is in, only `current`: a standard category may turn out to be inactive. */
    categoryOptions: (current: string) => offeredCategories(lists.ready ? DEFAULT_PAYMENT_CATEGORIES : [], lists.categories.active, lists.categories.inactive, current),
  };
}
