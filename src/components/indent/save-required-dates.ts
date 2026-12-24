"use client";

import { doc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { writeBatch } from "@/lib/firestore-safe-writes";

/** Firestore takes 500 writes at a time. */
const AT_ONCE = 400;

/**
 * Writes one required-at-site date onto BOQ items; an empty one clears it. `onSaved` hears of each
 * part as it is through, so when a later part fails the caller knows what already stands.
 */
export async function saveRequiredDates(
  projectId: string,
  boqItemIds: readonly string[],
  date: string,
  onSaved: (ids: readonly string[]) => void,
): Promise<void> {
  for (let from = 0; from < boqItemIds.length; from += AT_ONCE) {
    const ids = boqItemIds.slice(from, from + AT_ONCE);
    const batch = writeBatch(db);
    for (const id of ids) {
      batch.update(doc(db, "projects", projectId, "boqItems", id), { requiredAtSiteDate: date });
    }
    await batch.commit();
    onSaved(ids);
  }
}
