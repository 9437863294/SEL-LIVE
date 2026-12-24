"use client";

import { useState } from "react";

/**
 * Pages a register that is already in memory, for the shared `Pager`:
 *
 *   const paging = usePaging(filteredRows);
 *   <PmDataList rows={paging.rows} … />
 *   <Pager {...paging.pager} />
 *
 * Search, filter, totals and export work on the whole list — page last. A filter that shortens the
 * list never strands the reader on an empty page.
 */
export function usePaging<T>(rows: readonly T[], initialSize = 50) {
  const [pageSize, setPageSize] = useState(initialSize);
  const [requested, setRequested] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(requested, pages);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    /** The position of the page's first row in the whole list, for a running serial number. */
    offset: (page - 1) * pageSize,
    pager: {
      page,
      pages,
      total: rows.length,
      pageSize,
      onPage: setRequested,
      onPageSize: (size: number) => {
        setPageSize(size);
        setRequested(1);
      },
    },
  };
}
