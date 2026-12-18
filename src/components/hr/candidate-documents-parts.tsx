'use client';

import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { HR_COLLECTIONS, type HrActivity } from '@/lib/hr-requirement';

/**
 * Pieces of the candidate documents page (candidate-documents-page.tsx) kept out of the page file:
 * the hero's tower picture and the "Recent activity" feed.
 */

/* ── hero picture ─────────────────────────────────────────────────────────────────────────────── */


/* ── recent activity ──────────────────────────────────────────────────────────────────────────── */

/**
 * The newest activity entries for a candidate and their document rows, live.
 *
 * One `in` query on `entityId` (at most 30 ids) plus the organisation — equality filters only, so
 * Firestore serves it from single-field indexes without a composite index (indexes are not deployed
 * with the app). Sorted here rather than with `orderBy`, which would need one. A failure (rules,
 * network) comes back as `error`, and the panel says so quietly.
 */
export function useDocumentActivity(organizationId: string | null | undefined, entityIds: string[], limit = 8) {
  const ids = Array.from(new Set(entityIds.filter(Boolean))).slice(0, 30);
  const key = ids.join(',');
  const [state, setState] = useState<{ key: string; rows: HrActivity[]; error: boolean; loaded: boolean }>({
    key: '',
    rows: [],
    error: false,
    loaded: false,
  });

  useEffect(() => {
    if (!organizationId || !key) return;
    const list = key.split(',');
    const stop = onSnapshot(
      query(collection(db, HR_COLLECTIONS.activities), where('organizationId', '==', organizationId), where('entityId', 'in', list)),
      snapshot => {
        const rows = snapshot.docs
          .map(entry => ({ id: entry.id, ...entry.data() }) as HrActivity)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setState({ key, rows, error: false, loaded: true });
      },
      () => setState({ key, rows: [], error: true, loaded: true }),
    );
    return stop;
  }, [organizationId, key]);

  // Entries for an older set of ids are not shown while the new query starts.
  const current = state.key === key;
  return {
    rows: current ? state.rows.slice(0, limit) : [],
    error: current && state.error,
    loading: Boolean(organizationId && key) && !(current && state.loaded),
  };
}
