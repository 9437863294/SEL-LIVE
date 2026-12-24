import { noteAddressChange } from "@/lib/navigation-history";

/**
 * Changes the query of the page on screen, in place: nothing is navigated or fetched again, a
 * refresh or a shared link opens the page as it is now, and the page opened next knows the address
 * to come back to.
 */
export function replaceQuery(query: string): void {
  const search = query ? `?${query}` : "";
  if (search === window.location.search) return;
  window.history.replaceState(null, "", `${window.location.pathname}${search}`);
  noteAddressChange();
}
