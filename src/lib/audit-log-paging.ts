/**
 * Paging and column order for Settings › Audit Logs, kept free of Firestore so both can be tested
 * on their own.
 */

/** One page read from the server: its rows, and the cursor to read the next page after. */
export interface AuditLogPage<Row, Cursor> {
  rows: Row[];
  /** The page's last document, or null when the page came back empty. */
  last: Cursor | null;
}

export interface ReadPagesResult<Row, Cursor> {
  /** Every row read, matching or not, in server order. */
  rows: Row[];
  /** Where the next read starts. */
  last: Cursor | null;
  /** The last page came back full, so the server may hold more. */
  hasMore: boolean;
}

/**
 * Reads pages of `size` until `size` of the rows read pass `match` (every row counts when there is
 * no `match`), the server runs out, or `maxPages` pages have been read.
 *
 * The page's search and its action, source, record, IP and changes filters only narrow the rows
 * already loaded. A plain "Load 100 more" under a search fetched 100 rows that could all fail it,
 * so the list stayed the same and the button looked broken. Reading on until that many rows match
 * makes each click show something. The page cap stops a filter that matches nothing from reading
 * the whole log.
 *
 * Returns null when `isStale` reports that a newer query has started, so its rows are dropped.
 */
export async function readAuditLogPages<Row, Cursor>({
  fetchPage,
  cursor,
  size,
  match,
  maxPages,
  isStale,
}: {
  fetchPage: (cursor: Cursor | null, size: number) => Promise<AuditLogPage<Row, Cursor>>;
  cursor: Cursor | null;
  size: number;
  match: ((row: Row) => boolean) | null;
  maxPages: number;
  isStale?: () => boolean;
}): Promise<ReadPagesResult<Row, Cursor> | null> {
  let rows: Row[] = [];
  let last = cursor;
  let hasMore = false;
  let matched = 0;
  let pages = 0;
  do {
    const page = await fetchPage(last, size);
    if (isStale?.()) return null;
    rows = rows.concat(page.rows);
    matched += match ? page.rows.filter(match).length : page.rows.length;
    last = page.last ?? last;
    hasMore = page.rows.length === size;
    pages += 1;
  } while (hasMore && matched < size && pages < maxPages);
  return { rows, last, hasMore };
}

type WithDetails = { details?: Record<string, unknown> | null };

const hasValue = (v: unknown) => v !== null && v !== undefined && v !== '';

/** The detail keys in `rows`, most common first, then A–Z. `changes` has its own column. */
export function rankDetailKeys(rows: readonly WithDetails[]): string[] {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    Object.entries(row.details ?? {}).forEach(([key, value]) => {
      if (key === 'changes' || !hasValue(value)) return;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  });
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key]) => key);
}

/**
 * The detail-column order after `rows` arrive. Keys already placed keep their places, and new keys
 * go after them, most common first. Ranking all loaded rows again on every load moved the columns
 * on screen whenever "Load more" changed which key was most common.
 */
export function extendDetailOrder(order: readonly string[], rows: readonly WithDetails[]): string[] {
  const placed = new Set(order);
  return [...order, ...rankDetailKeys(rows).filter((key) => !placed.has(key))];
}
