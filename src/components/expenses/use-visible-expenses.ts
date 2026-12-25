'use client';

/**
 * The expense requests a person may see, with the names they are shown by. Someone limited to
 * certain departments has only those fetched, so nobody else's requests reach the browser, and what
 * comes back is judged by the same test again.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where, type DocumentData, type QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Department, ExpenseRequest, Project } from '@/lib/types';

/** Firestore's cap on the values of one `in` filter. */
const IN_QUERY_LIMIT = 30;

/** Every document whose `field` is one of `values`, in as many `in` queries as that takes. */
export async function getDocsWhereIn(
  collectionName: string,
  field: string,
  values: readonly string[],
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const unique = Array.from(new Set(values.filter(Boolean)));
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += IN_QUERY_LIMIT) chunks.push(unique.slice(index, index + IN_QUERY_LIMIT));
  const snapshots = await Promise.all(
    chunks.map(chunk => getDocs(query(collection(db, collectionName), where(field, 'in', chunk)))),
  );
  return snapshots.flatMap(snapshot => snapshot.docs);
}

export function useVisibleExpenses({
  enabled,
  seesEveryDepartment,
  canViewDepartment,
}: {
  /** False until permissions and User Roles have settled, and for someone the page refuses. */
  enabled: boolean;
  seesEveryDepartment: boolean;
  canViewDepartment: (departmentId: string) => boolean;
}) {
  const [loaded, setLoaded] = useState<{ expenses: ExpenseRequest[]; departments: Department[]; projects: Project[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      setFailed(false);
      try {
        const [departmentsSnap, projectsSnap] = await Promise.all([
          getDocs(collection(db, 'departments')),
          getDocs(collection(db, 'projects')),
        ]);
        const departments = departmentsSnap.docs.map(entry => ({ id: entry.id, ...entry.data() }) as Department);
        const docs = seesEveryDepartment
          ? (await getDocs(collection(db, 'expenseRequests'))).docs
          : await getDocsWhereIn('expenseRequests', 'departmentId', departments.map(entry => entry.id).filter(canViewDepartment));
        if (cancelled) return;
        setLoaded({
          departments,
          projects: projectsSnap.docs.map(entry => ({ id: entry.id, ...entry.data() }) as Project),
          expenses: docs.map(entry => ({ ...(entry.data() as ExpenseRequest), id: entry.id })),
        });
      } catch (error) {
        console.error('Could not read the expense requests:', error);
        if (!cancelled) {
          setLoaded(null);
          setFailed(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled, seesEveryDepartment, canViewDepartment, attempt]);

  const expenses = useMemo(
    () => (loaded?.expenses ?? []).filter(expense => canViewDepartment(expense.departmentId)),
    [loaded, canViewDepartment],
  );
  const departments = useMemo(
    () => (loaded?.departments ?? []).filter(entry => canViewDepartment(entry.id)),
    [loaded, canViewDepartment],
  );
  const retry = useCallback(() => setAttempt(n => n + 1), []);

  return { expenses, departments, projects: loaded?.projects ?? NO_PROJECTS, isLoading: enabled && !loaded && !failed, failed, retry };
}

const NO_PROJECTS: Project[] = [];
