'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { noteAddressChange } from '@/lib/navigation-history';
import { DEFAULT_COLUMNS, isColumnKey, type ColumnKey } from './column-keys';
import { EMPTY_FILTERS, REGISTER_VIEWS, registerQuery, registerStateFromQuery, type RegisterFilters, type RegisterState, type RegisterView } from './register-model';

/**
 * Keeps the address in step with the filters without telling Next.js, so Back from a payment (and a
 * reload) returns to the same list. The entry's own state is passed back in, which Next.js reads as
 * its own change and lets through: a write it acted on could cancel a navigation already under way.
 */
function writeAddress(query: string) {
  const next = `${window.location.pathname}${query ? `?${query}` : ''}`;
  if (next === `${window.location.pathname}${window.location.search}`) return;
  window.history.replaceState(window.history.state, '', next);
  noteAddressChange();
}

/** The quick view, filters and page: from the address on arrival, then the user's own. */
export function useRegisterState() {
  const params = useSearchParams();
  const address = params?.toString() ?? '';
  const [held, setHeld] = useState(() => ({ address, state: registerStateFromQuery(new URLSearchParams(address)) }));
  // Followed again only when a link leads back here with another address; a filter the user has
  // cleared is never put back by the one they arrived with.
  if (held.address !== address) setHeld({ address, state: registerStateFromQuery(new URLSearchParams(address)) });

  const { state } = held;
  useEffect(() => {
    const pathname = window.location.pathname;
    const timer = setTimeout(() => {
      if (window.location.pathname === pathname) writeAddress(registerQuery(state));
    }, 200);
    return () => clearTimeout(timer);
  }, [state]);

  const change = useCallback((patch: Partial<RegisterState>) => setHeld((current) => ({ ...current, state: { ...current.state, page: 1, ...patch } })), []);
  const changeFilters = useCallback(
    (patch: Partial<RegisterFilters>) =>
      setHeld((current) => ({ ...current, state: { ...current.state, page: 1, filters: { ...current.state.filters, ...patch } } })),
    [],
  );
  return { state, change, changeFilters };
}

/* ── what this browser remembers ────────────────────────────────────────────────────────────── */

function readStored(key: string): unknown {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(window.localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

/** False when the browser refuses to store (private mode, or storage full). */
function store(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const readColumns = (value: unknown): ColumnKey[] | null => (Array.isArray(value) ? value.filter(isColumnKey) : null);

/** The columns this user last chose, kept per person because several share one PC. */
export function useRegisterColumns(userId: string) {
  const key = `rp-register-columns:${userId}`;
  const [columns, setColumns] = useState<ColumnKey[]>(() => readColumns(readStored(key)) ?? DEFAULT_COLUMNS);
  const choose = useCallback(
    (next: ColumnKey[]) => {
      setColumns(next);
      store(key, next);
    },
    [key],
  );
  return { columns, choose };
}

export interface SavedView {
  id: string;
  name: string;
  view: RegisterView;
  filters: RegisterFilters;
  columns: ColumnKey[];
}

/** Only what still makes sense is taken from storage: it may have been written by an older version. */
function readView(value: unknown): SavedView | null {
  const saved = value as Partial<SavedView> | null;
  if (!saved || typeof saved.id !== 'string' || typeof saved.name !== 'string') return null;
  const filters = { ...EMPTY_FILTERS };
  for (const key of Object.keys(EMPTY_FILTERS) as Array<keyof RegisterFilters>) {
    const stored = saved.filters?.[key];
    if (typeof stored === typeof EMPTY_FILTERS[key]) Object.assign(filters, { [key]: stored });
  }
  return {
    id: saved.id,
    name: saved.name,
    view: REGISTER_VIEWS.find((view) => view.key === saved.view)?.key ?? 'all',
    filters,
    columns: readColumns(saved.columns) ?? DEFAULT_COLUMNS,
  };
}

export function useSavedViews(userId: string) {
  const key = `rp-register-views:${userId}`;
  const [views, setViews] = useState<SavedView[]>(() => {
    const stored = readStored(key);
    return Array.isArray(stored) ? stored.map(readView).filter((view): view is SavedView => view !== null) : [];
  });
  /** Saving under a name already used replaces that view. Returns whether the browser kept it. */
  const save = (view: Omit<SavedView, 'id'>) => {
    const same = views.find((item) => item.name.toLowerCase() === view.name.toLowerCase());
    const saved: SavedView = { ...view, id: same?.id ?? `${Date.now()}` };
    const next = same ? views.map((item) => (item.id === same.id ? saved : item)) : [...views, saved];
    setViews(next);
    return store(key, next);
  };
  const remove = (id: string) => {
    const next = views.filter((item) => item.id !== id);
    setViews(next);
    store(key, next);
  };
  return { views, save, remove };
}
