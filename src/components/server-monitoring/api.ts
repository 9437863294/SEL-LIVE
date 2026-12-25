'use client';

/** The browser side of /api/server-monitoring, and what the address says a screen should show. */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { auth } from '@/lib/firebase';
import { monitoringRightsFrom, type MonitoringRights } from '@/lib/server-monitoring/permissions';
import { DAY_MS, HOUR_MS, isRangePreset, toIstInput, type RangePreset } from '@/lib/server-monitoring/time';
import { viewAsHeaders } from '@/lib/view-as';

const BASE = '/api/server-monitoring';

async function ask<T>(path: string, init: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const response = await fetch(`${BASE}/${path}`, { ...init, cache: 'no-store', headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...viewAsHeaders(), ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || 'The request failed. Please try again.');
  return body;
}
export const monitoringGet = <T,>(path: string, signal?: AbortSignal) => ask<T>(path, { signal });
export const monitoringPut = <T,>(path: string, body: unknown) => ask<T>(path, { method: 'PUT', body: JSON.stringify(body) });

/** What the signed-in person may open here. The server decides again on every request. */
export function useMonitoringRights(): { rights: MonitoringRights; loading: boolean } {
  const { can, isLoading } = useAuthorization();
  const rights = useMemo(() => monitoringRightsFrom((action, resource) => can(action, resource)), [can]);
  return { rights, loading: isLoading };
}

export interface ViewState {
  range: RangePreset;
  from: string;
  to: string;
  service: string;
  auto: boolean;
  /** What the API is asked with. */
  query: string;
  /** Any other value of the address, such as a screen's own filter. */
  param: (name: string) => string;
  change: (next: Record<string, string | null>) => void;
  /** An address with the period and service kept, and these beside them. On the same screen its filters stay too. */
  href: (path: string, values?: Record<string, string>) => string;
  /** This screen without one value: the list a detail was opened from, as it was. */
  without: (name: string) => string;
}

/** The range, service and refresh live in the address, so a copied link opens the same view. */
export function useViewState(): ViewState {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const asked = params.get('range');
  const range: RangePreset = isRangePreset(asked) ? asked : 'today';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const service = params.get('service') ?? '';
  const query = useMemo(() => {
    const next = new URLSearchParams({ range });
    if (range === 'custom') {
      if (from) next.set('from', from);
      if (to) next.set('to', to);
    }
    if (service) next.set('service', service);
    return next.toString();
  }, [range, from, to, service]);
  const change = useCallback<ViewState['change']>(
    (values) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const text = next.toString();
      router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  const param = useCallback((name: string) => params.get(name) ?? '', [params]);
  const href = useCallback((path: string, values: Record<string, string> = {}) => `${path}?${new URLSearchParams({ ...(path === pathname ? Object.fromEntries(params) : {}), ...Object.fromEntries(new URLSearchParams(query)), ...values })}`, [query, params, pathname]);
  const without = useCallback(
    (name: string) => {
      const next = new URLSearchParams(params.toString());
      next.delete(name);
      return next.size ? `${pathname}?${next}` : pathname;
    },
    [params, pathname],
  );
  return { range, from, to, service, auto: params.get('auto') === '1', query, param, change, href, without };
}

/** The same stretch of time for a search of the log, which reaches a week at a time. */
export const logPeriod = (from: number, to: number): Record<string, string> => ({ range: 'custom', from: toIstInput(Math.max(from, to - 7 * DAY_MS)), to: toIstInput(to + 60_000) });
/** Half an hour on either side of one moment. */
export const around = (at: number): Record<string, string> => logPeriod(at - HOUR_MS / 2, at + HOUR_MS / 2);

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * One view, asked again when `path` changes, on `reload`, and every `everySeconds` while the page is
 * in front. The last answer stays on screen while the next one is on its way.
 */
export function useMonitoring<T>(path: string | null, everySeconds: number | null = null): Loaded<T> {
  const { user } = useAuth();
  const [state, setState] = useState<{ path: string | null; turn: number; data: T | null; error: string | null }>({ path: null, turn: 0, data: null, error: null });
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((value) => value + 1), []);

  // Its ID, and not the object, which is made anew while the directory loads: some answers are audited.
  const userId = user?.id;
  useEffect(() => {
    if (!userId || !path) return;
    const controller = new AbortController();
    monitoringGet<T>(path, controller.signal)
      .then((data) => !controller.signal.aborted && setState({ path, turn, data, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((held) => ({ path, turn, data: held.path === path ? held.data : null, error: error instanceof Error ? error.message : 'The request failed.' }));
      });
    return () => controller.abort();
  }, [path, userId, turn]);

  useEffect(() => {
    if (!everySeconds) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, everySeconds * 1000);
    return () => clearInterval(timer);
  }, [everySeconds, reload]);

  return { data: state.data, error: state.error, loading: state.path !== path || state.turn !== turn, reload };
}
