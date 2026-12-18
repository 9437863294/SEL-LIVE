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

const FLOW_CSS = `
.hrdoc-flow{stroke-dasharray:4 22;animation:hrdoc-flow 4s linear infinite}
@keyframes hrdoc-flow{to{stroke-dashoffset:-104}}
@media (prefers-reduced-motion:reduce){.hrdoc-flow{animation:none}}
`;

/** Transmission towers on the hills, with energy running along the lines (from the user's design). */
export function DocumentsHeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 550 170" preserveAspectRatio="xMaxYMax slice" className={className} aria-hidden="true">
      <style>{FLOW_CSS}</style>
      <circle cx="410" cy="48" r="39" fill="#fff1bd" />
      <path d="M0 143Q130 65 250 125T550 86V170H0Z" fill="#b5b2d8" />
      <path d="M0 165Q190 105 340 142T550 111V170H0Z" fill="#8a9fc2" />
      <g fill="none" stroke="#555c91" strokeWidth="2">
        <path d="M180 164L220 10L260 164M190 125H250L202 80H238L190 125M202 80L228 49H212L238 80M212 49L220 10L228 49M215 33L183 47H257L225 33M208 66L175 80H265L232 66M390 164L420 43L450 164M398 130H442L408 94H432L398 130M408 94L426 68H414L432 94M414 68L420 43L426 68M414 67L389 79H451L426 67M0 47Q90 108 183 47M257 47Q325 112 389 79M451 79Q505 115 550 65M0 80Q80 140 175 80M265 80Q325 145 408 94" />
      </g>
      <path className="hrdoc-flow" d="M0 47Q90 108 183 47M257 47Q325 112 389 79M451 79Q505 115 550 65" fill="none" stroke="#fff" strokeWidth="3" />
    </svg>
  );
}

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
