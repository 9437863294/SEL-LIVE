import type { Firestore } from 'firebase-admin/firestore';
import type { FlowStepLike } from '@/lib/daily-requisition-flow';
import type { DailyRequisitionEntry } from '@/lib/types';
import {
  carriesRef,
  orderMatches,
  refKey,
  refSpellings,
  toLookupMatch,
  type RequisitionLookupResult,
} from '@/lib/requisition-lookup-core';

/** Firestore's limit on the values of an `in` filter. */
const IN_LIMIT = 30;

/**
 * Every requisition's two numbers, for the refs an exact query does not find. Firestore compares
 * exactly, so "sel/rec/7" typed against "Sel/Rec/7" stored, or a number saved with a stray space,
 * is only found by reading the numbers themselves. Kept for a minute: a requisition newer than that
 * was numbered by the module and is caught by the exact query.
 */
const INDEX_MS = 60_000;
let index: { at: number; db: Firestore; rows: Array<{ id: string; receptionNo: string; depNo: string }> } | null = null;

async function numbersOf(db: Firestore, now: number) {
  if (index && index.db === db && now - index.at < INDEX_MS) return index.rows;
  const snap = await db.collection('dailyRequisitions').select('receptionNo', 'depNo').get();
  const rows = snap.docs.map((entry) => {
    const data = entry.data() as { receptionNo?: unknown; depNo?: unknown };
    return { id: entry.id, receptionNo: refKey(data.receptionNo), depNo: refKey(data.depNo) };
  });
  index = { at: now, db, rows };
  return rows;
}

const chunked = <T,>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
};

/** The requisitions carrying each ref as their Reception No. or DEP No., whatever its case or padding. */
export async function findRequisitions(db: Firestore, refs: readonly string[], now = Date.now()): Promise<RequisitionLookupResult[]> {
  type Entry = Partial<DailyRequisitionEntry> & { id: string };
  const requisitions = db.collection('dailyRequisitions');
  const found = new Map<string, Entry>();

  const spellings = [...new Set(refs.flatMap(refSpellings))];
  const exact = await Promise.all(
    chunked(spellings, IN_LIMIT).flatMap((chunk) => [
      requisitions.where('receptionNo', 'in', chunk).get(),
      requisitions.where('depNo', 'in', chunk).get(),
    ]),
  );
  for (const snap of exact) for (const entry of snap.docs) found.set(entry.id, { ...entry.data(), id: entry.id });

  // Not found, or only as cancelled ones: look past the exact spelling before saying there is none.
  const isSettled = (ref: string) => {
    const key = refKey(ref);
    return [...found.values()].some((entry) => carriesRef(entry, key) && entry.status !== 'Cancelled');
  };
  const open = new Set(refs.filter((ref) => refKey(ref) && !isSettled(ref)).map(refKey));
  if (open.size) {
    const rows = await numbersOf(db, now);
    const ids = rows.filter((row) => !found.has(row.id) && (open.has(row.receptionNo) || open.has(row.depNo))).map((row) => row.id);
    // Read afresh: the index is a minute old at most, but its status would be a guess.
    const snaps = await Promise.all(ids.map((id) => requisitions.doc(id).get()));
    for (const snap of snaps) if (snap.exists) found.set(snap.id, { ...snap.data(), id: snap.id });
  }

  let steps: FlowStepLike[] = [];
  if (found.size) {
    const workflow = await db.collection('workflows').doc('daily-requisition-workflow').get();
    const stored = workflow.exists ? workflow.data()?.steps : null;
    if (Array.isArray(stored)) steps = stored as FlowStepLike[];
  }

  return refs.map((ref) => {
    const key = refKey(ref);
    const matches = [...found.values()].filter((entry) => carriesRef(entry, key)).map((entry) => toLookupMatch(entry, steps));
    return { ref, matches: orderMatches(matches) };
  });
}
