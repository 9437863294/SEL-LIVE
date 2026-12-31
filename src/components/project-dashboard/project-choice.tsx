'use client';

/** The project a page of this module is about: in its address, else the one opened last in this browser. */

import { useMemo, useSyncExternalStore } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { SearchSelect } from '@/components/driver-management/trips/trip-ui';
import type { ProjectChoice } from '@/lib/project-dashboard/figures';

import { useProjectChoices } from './api';

const LAST_PROJECT = 'project-dashboard:last';
/** In the address in place of a project, on a page that shows them all. */
export const ALL_PROJECTS = 'all';

const readLast = () => {
  try {
    return window.localStorage.getItem(LAST_PROJECT);
  } catch {
    return null;
  }
};
const never = () => () => undefined;

export const optionsOf = (choices: readonly ProjectChoice[]) => {
  const ended = choices.some((choice) => !choice.active);
  return choices.map((choice) => ({ value: choice.id, label: choice.name, hint: choice.code ?? undefined, group: ended ? (choice.active ? 'Running' : 'Closed or inactive') : undefined }));
};

export function useProjectChoice() {
  const router = useRouter();
  const pathname = usePathname() ?? '/project-dashboard';
  const params = useSearchParams();
  const choices = useProjectChoices();
  const last = useSyncExternalStore(never, readLast, () => null);
  const asked = params.get('project');
  const options = useMemo(() => optionsOf(choices.data ?? []), [choices.data]);
  const offered = (id: string | null) => (id ? choices.data?.find((choice) => choice.id === id) ?? null : null);
  const chosen = offered(asked) ?? (asked ? null : offered(last) ?? (choices.data?.length === 1 ? choices.data[0]! : null));
  const choose = (id: string | null) => {
    if (!id) return;
    try {
      // "All" is a view of this page alone; the others go on with the project opened last.
      if (id !== ALL_PROJECTS) window.localStorage.setItem(LAST_PROJECT, id);
    } catch {
      // Private browsing: the project is then only in the address.
    }
    router.replace(`${pathname}?project=${encodeURIComponent(id)}`, { scroll: false });
  };
  return { choices, options, asked, chosen, choose };
}

/** The picker in a page's header. */
export function ProjectPicker({ choice, hasAll = false }: { choice: ReturnType<typeof useProjectChoice>; /** Offers every project at once, first in the list. */ hasAll?: boolean }) {
  const { choices, asked, chosen, choose } = choice;
  const offersAll = hasAll && choice.options.length > 1;
  const options = offersAll ? [{ value: ALL_PROJECTS, label: 'All projects', hint: 'Side by side', group: undefined }, ...choice.options] : choice.options;
  return (
    <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">
      <label htmlFor="project-dashboard-project" className="sr-only">
        Project
      </label>
      <SearchSelect id="project-dashboard-project" options={options} value={offersAll && asked === ALL_PROJECTS ? ALL_PROJECTS : chosen?.id ?? null} onChange={choose} placeholder={choices.loading ? 'Loading projects…' : 'Choose a project'} emptyText="No project matches." disabled={!options.length} />
    </div>
  );
}
