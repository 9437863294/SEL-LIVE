'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthorization } from '@/hooks/useAuthorization';
import { LICENCES } from '@/lib/insurance-service';
import { LICENCE_URGENCY, licenceExpiry, licenceState, type LicenceState } from '@/lib/insurance-licences';
import type { InsuranceLicence } from '@/lib/types';

/** A licence with its standing today worked out once, for every list and figure on the page. */
export type LicenceRow = InsuranceLicence & { _state: LicenceState; _until: Date | null };

/** Reads the licence register for whoever may see it: the register, the due list and the dashboard share it. */
export function useLicences() {
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Licences');
  const [licences, setLicences] = useState<InsuranceLicence[]>([]);
  /** When the register was last read; null until it has been. */
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, LICENCES));
      setLicences(snap.docs.map((d) => ({ id: d.id, ...d.data() } as InsuranceLicence)));
      setLoadedAt(new Date());
    } catch (error) {
      console.error('Error loading licences:', error);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);
  /** Read again, with the page showing that it is loading. */
  const reload = useCallback(() => {
    setIsLoading(true);
    setFailed(false);
    return load();
  }, [load]);

  useEffect(() => {
    if (!authLoading && canView) load();
  }, [authLoading, canView, load]);

  // Most urgent first; within a standing, the one that runs out soonest.
  const rows = useMemo<LicenceRow[]>(() => {
    const now = loadedAt ?? new Date();
    return licences
      .map((l) => ({ ...l, _state: licenceState(l, now), _until: licenceExpiry(l) }))
      .sort((a, b) => LICENCE_URGENCY[a._state] - LICENCE_URGENCY[b._state] || (a._until?.getTime() ?? Infinity) - (b._until?.getTime() ?? Infinity) || a.licence_type.localeCompare(b.licence_type));
  }, [licences, loadedAt]);

  return { rows, loadedAt, reload, failed, denied: !authLoading && !canView, isLoading: authLoading || (canView && isLoading) };
}
