'use client';

import { useMemo, useSyncExternalStore } from 'react';

/** The reports this browser opened last, newest first: what the reports page offers at the top. */
const KEY = 'sel-live:recurring-payments:recent-reports';
const KEEP = 5;
const listeners = new Set<() => void>();

// Every access is guarded: storage can be blocked or full, and the list is only a convenience.
function read(): string {
  try {
    return window.localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

const idsIn = (stored: string) => stored.split(',').filter(Boolean);

export function rememberReport(id: string) {
  const stored = read();
  const next = [id, ...idsIn(stored).filter((item) => item !== id)].slice(0, KEEP).join(',');
  if (next === stored) return;
  try {
    window.localStorage.setItem(KEY, next);
  } catch {
    return;
  }
  listeners.forEach((listener) => listener());
}

export function useRecentReports(): string[] {
  const stored = useSyncExternalStore(subscribe, read, () => '');
  return useMemo(() => idsIn(stored), [stored]);
}
