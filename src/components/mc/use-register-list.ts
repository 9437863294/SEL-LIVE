"use client";

/**
 * What the clearance register and the inspection call register do with their list: the view, which
 * lives in the address so a refresh keeps it and a link can point at one, the filters, the order, the
 * page and which rows are open.
 */

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePaging } from "@/components/project-management/use-paging";
import { todayIso } from "@/lib/iso-date";
import {
  NO_DOCUMENT_FILTERS,
  type DocumentFilters,
  type DocumentSort,
} from "@/lib/project-management-mc-register";

/** Paging is offered once a list is longer than one page of it. */
export const REGISTER_PAGE = 50;

export interface RegisterSelection<View extends string> {
  view: View;
  filters: DocumentFilters;
  sort: DocumentSort;
  /** `YYYY-MM-DD`; some views depend on it. */
  today: string;
}

export function useRegisterList<Row extends { id: string }, View extends string>({
  records,
  parseView,
  select,
}: {
  records: readonly Row[];
  /** The view an address names; the whole register for one it does not know. */
  parseView: (value: string | null | undefined) => View;
  /** Filters and sorts. A module's own function, so that it keeps its identity. */
  select: (records: readonly Row[], selection: RegisterSelection<View>) => Row[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const today = todayIso();
  const view = parseView(searchParams?.get("view"));
  const [filters, setFilters] = useState<DocumentFilters>(NO_DOCUMENT_FILTERS);
  const [sort, setSort] = useState<DocumentSort>("newest");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const shown = useMemo(
    () => select(records, { view, filters, sort, today }),
    [records, select, view, filters, sort, today],
  );
  const paging = usePaging(shown, REGISTER_PAGE);
  const { onPage } = paging.pager;

  const setView = (next: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (parseView(next) === parseView(null)) params.delete("view");
    else params.set("view", next);
    onPage(1);
    router.replace(`?${params.toString()}`, { scroll: false });
  };

  return {
    today,
    view,
    setView,
    filters,
    changeFilters: (change: Partial<DocumentFilters>) => {
      setFilters((current) => ({ ...current, ...change }));
      onPage(1);
    },
    /** Takes the search, every filter and the view off. */
    clear: () => {
      setFilters(NO_DOCUMENT_FILTERS);
      onPage(1);
      if (view !== parseView(null)) setView("");
    },
    sort,
    changeSort: (next: DocumentSort) => {
      setSort(next);
      onPage(1);
    },
    shown,
    paging,
    expanded,
    toggle: (id: string) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
  };
}
