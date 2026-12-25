'use client';

/**
 * Department names by id, for the payments and vouchers that store a department. A payment keeps
 * the name it had when it was issued; this gives today's name, and the only one there is for a
 * payment issued while the names could not be read. Empty (never an error) for someone who may not
 * read departments: the stored name is shown then.
 */

import { useEffect, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';

const EMPTY: ReadonlyMap<string, string> = new Map();

export function useDepartmentNames(enabled = true): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(EMPTY);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getDocs(collection(db, 'departments'))
      .then((snap) => {
        if (!cancelled) setNames(new Map(snap.docs.map((d) => [d.id, String(d.data().name ?? '').trim()])));
      })
      .catch((error) => console.warn('Department names could not be read; showing the names stored on the payments.', error));
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return names;
}
