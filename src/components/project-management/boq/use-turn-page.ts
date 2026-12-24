import { useRef } from "react";

/**
 * Turns the page of a list and goes back to its first row: the table's own box on a desktop, and on
 * a phone, where the cards run down the page, the page itself. `listRef` goes round the list.
 */
export function useTurnPage(onPage: (page: number) => void) {
  const listRef = useRef<HTMLDivElement>(null);
  const turnPage = (page: number) => {
    onPage(page);
    const list = listRef.current;
    list?.querySelector('[data-slot="data-list-table"]')?.scrollTo({ top: 0 });
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
  };
  return { listRef, turnPage };
}
