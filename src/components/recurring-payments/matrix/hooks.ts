'use client';

/** What the four month-by-month reports share: names, the working calendar, printing and paging. */

import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useAuth } from '@/components/auth/AuthProvider';
import { personOptionLabel } from '@/lib/people-directory';
import { loadWorkingCalendar, type RecurrenceOptions } from '@/lib/recurring-payments';
import { financialYearOf, financialYearsOf } from '@/lib/recurring-payments-analytics';
import type { PaymentObligation } from '@/lib/recurring-payments';
import { makeIsWorkingDay } from '@/lib/working-hours';
import { useGlobalScopes } from '../use-global-scopes';

interface ScopedRecord {
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
}

/**
 * A record's project and department by their present names, falling back to the name stored on it.
 * Grouping by the stored name would split a project's figures in two the day it is renamed.
 */
export function useScopeNames() {
  const { projects, departments, activeProjects } = useGlobalScopes();
  return useMemo(() => {
    const projectNames = new Map(projects.map((project) => [project.id, project.projectName]));
    const departmentNames = new Map(departments.map((department) => [department.id, department.name]));
    return {
      activeProjects,
      projectOf: (record: ScopedRecord) => (projectNames.get(record.projectId || '') || record.projectName || '').trim(),
      departmentOf: (record: ScopedRecord) => (departmentNames.get(record.departmentId || '') || record.department || '').trim(),
    };
  }, [projects, departments, activeProjects]);
}

/** Owners as pickers show them. `names` covers people whose login is no longer in the directory. */
export function useOwnerLabel(names: ReadonlyMap<string, string>) {
  const { users } = useAuth();
  return useMemo(() => {
    const labels = new Map(users.map((user) => [user.id, personOptionLabel(user)]));
    return (id?: string) => (id ? labels.get(id) || names.get(id) || 'Person not found' : '');
  }, [users, names]);
}

/**
 * The company's working days, for due dates set to the last working day of a month. Until they load
 * the schedule assumes Monday to Friday, so nothing waits for this.
 */
export function useCycleOptions(): RecurrenceOptions {
  const [options, setOptions] = useState<RecurrenceOptions>({});
  useEffect(() => {
    let live = true;
    void loadWorkingCalendar().then(({ workingHours, holidays }) => {
      if (live) setOptions({ isWorkingDay: makeIsWorkingDay(workingHours, holidays) });
    });
    return () => {
      live = false;
    };
  }, []);
  return options;
}

/** The financial years there are payments in, newest first; `withNext` adds the coming one. */
export function useYearOptions(payments: PaymentObligation[], today: string, withNext = false): string[] {
  return useMemo(() => {
    const years = financialYearsOf(payments, today);
    if (!withNext) return years;
    const next = financialYearOf(`${Number(financialYearOf(today).slice(0, 4)) + 1}-04-01`);
    return years.includes(next) ? years : [next, ...years].sort().reverse();
  }, [payments, today, withNext]);
}

/** True while the browser lays the page out for paper, so a paged table can print every row. */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // Synchronous: the browser takes its picture of the page as soon as this event returns.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}

export const PAGE_SIZE = 50;

/**
 * One page of a list, or all of it on paper. Spread `pager` onto `Pager`. `view` names what is
 * listed: when it changes, the list opens on its first page again.
 */
export function usePages<T>(rows: readonly T[], view = '') {
  const [wanted, setWanted] = useState({ view, page: 1 });
  const printing = usePrinting();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  // Clamped on read, so a filter that shortens the list never leaves an empty page showing.
  const page = wanted.view === view ? Math.min(wanted.page, pages) : 1;
  return {
    shown: printing ? rows : rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    paged: rows.length > PAGE_SIZE,
    pager: { page, pages, total: rows.length, pageSize: PAGE_SIZE, onPage: (next: number) => setWanted({ view, page: next }) },
  };
}
