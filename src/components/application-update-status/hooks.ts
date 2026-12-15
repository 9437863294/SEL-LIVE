'use client';

/**
 * Data hooks for Application Update Status.
 *
 * The period lives in the address (`?preset=last7`, or `?from=…&to=…`), so every drill-down link
 * keeps it and a copied link opens the same view. `periodQuery` is what links append.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { auditRightsFrom, type AuditRights } from '@/lib/audit/audit-permissions';
import { auditFiltersToParams, type AuditFilters } from '@/lib/audit/audit-query';
import { clampPeriod, isPeriodPreset, periodRange, type Period, type PeriodPreset } from '@/lib/audit/audit-time';

import {
  auditGet,
  type CoverageResponse,
  type EventResponse,
  type EventsResponse,
  type RecordsResponse,
  type SummaryResponse,
} from './api';

/* ── rights ──────────────────────────────────────────────────────────────────────────────────── */

/** What the signed-in person may see here. The server decides again on every request. */
export function useAuditRights(): { rights: AuditRights; loading: boolean } {
  const { can, isLoading } = useAuthorization();
  const rights = useMemo(() => auditRightsFrom((action, resource) => can(action, resource)), [can]);
  return { rights, loading: isLoading };
}

/* ── the period ──────────────────────────────────────────────────────────────────────────────── */

export interface PeriodState {
  preset: PeriodPreset;
  period: Period;
  /** `preset=…` or `from=…&to=…`, for links that keep the period. */
  periodQuery: string;
  setPreset: (preset: PeriodPreset) => void;
  setCustom: (from: string, to: string) => void;
}

export function usePeriod(defaultPreset: PeriodPreset = 'today'): PeriodState {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const rawPreset = params.get('preset');
  const from = params.get('from');
  const to = params.get('to');
  const preset: PeriodPreset = isPeriodPreset(rawPreset) ? rawPreset : from || to ? 'custom' : defaultPreset;
  // Worked out once per address: a preset's days move at midnight, and a re-render must not.
  const period = useMemo(
    () => (preset === 'custom' ? clampPeriod(from, to) : periodRange(preset)),
    [preset, from, to],
  );
  const periodQuery = preset === 'custom' ? `from=${period.from}&to=${period.to}` : `preset=${preset}`;

  const replace = useCallback(
    (update: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(params.toString());
      update(next);
      next.delete('cursor');
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const setPreset = useCallback(
    (value: PeriodPreset) =>
      replace((next) => {
        if (value === 'custom') {
          next.delete('preset');
          next.set('from', period.from);
          next.set('to', period.to);
        } else {
          next.set('preset', value);
          next.delete('from');
          next.delete('to');
        }
      }),
    [replace, period],
  );

  const setCustom = useCallback(
    (nextFrom: string, nextTo: string) =>
      replace((next) => {
        const clamped = clampPeriod(nextFrom, nextTo);
        next.delete('preset');
        next.set('from', clamped.from);
        next.set('to', clamped.to);
      }),
    [replace],
  );

  return { preset, period, periodQuery, setPreset, setCustom };
}

/** `href` with the period (and any extra parameters) appended. */
export function withQuery(href: string, ...queries: Array<string | URLSearchParams | null | undefined>): string {
  const parts = queries.map((q) => (q ? q.toString() : '')).filter(Boolean);
  if (!parts.length) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

/* ── fetching ────────────────────────────────────────────────────────────────────────────────── */

interface Loadable<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** One GET, refetched when `key` changes; cancelled when it changes again. */
function useAuditQuery<T>(path: string, params: URLSearchParams | null, options: { again?: (data: T) => boolean } = {}): Loadable<T> {
  const { user } = useAuth();
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; loading: boolean }>({ key: '', data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  const { again } = options;
  const key = params ? `${path}?${params.toString()}` : '';

  useEffect(() => {
    if (!user || !params) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let rounds = 0;
    const run = () => {
      setState((prev) => ({ key, data: prev.key === key ? prev.data : null, error: null, loading: true }));
      auditGet<T>(path, params, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setState({ key, data, error: null, loading: false });
          // A long period's first load counts its days in rounds: ask again until all are in.
          if (again?.(data) && rounds < 40) {
            rounds += 1;
            timer = setTimeout(run, 400);
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setState((prev) => ({ key, data: prev.key === key ? prev.data : null, error: error instanceof Error ? error.message : 'The request failed.', loading: false }));
        });
    };
    run();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
    // `params` is captured through `key`; `again` is a module constant at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, user, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = state.key === key;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: !current || state.loading, reload };
}

const summaryPending = (data: SummaryResponse) => data.pending.length > 0;
const coveragePending = (data: CoverageResponse) => data.countingDaysPending > 0;

export interface SummaryQuery {
  module?: string | null;
  page?: string | null;
  user?: string | null;
  department?: string | null;
  project?: string | null;
}

/** Every figure for a period, refetched while days are still being counted. */
export function useSummary(period: Period, query: SummaryQuery = {}, enabled = true): Loadable<SummaryResponse> {
  const params = useMemo(() => {
    if (!enabled) return null;
    const p = new URLSearchParams({ from: period.from, to: period.to });
    if (query.module) p.set('module', query.module);
    if (query.page !== undefined && query.page !== null) p.set('page', query.page);
    if (query.user) p.set('user', query.user);
    if (query.department) p.set('department', query.department);
    if (query.project) p.set('project', query.project);
    return p;
  }, [enabled, period.from, period.to, query.module, query.page, query.user, query.department, query.project]);
  return useAuditQuery<SummaryResponse>('/summary', params, { again: summaryPending });
}

/** The records a period's events touched. */
export function useRecordsTouched(filters: AuditFilters | null): Loadable<RecordsResponse> {
  const params = useMemo(() => {
    if (!filters) return null;
    const p = auditFiltersToParams(filters);
    p.set('view', 'records');
    return p;
  }, [filters]);
  return useAuditQuery<RecordsResponse>('/events', params);
}

/** One event in full, or one record's lifecycle. */
export function useEventDetail(query: { id?: string | null; record?: string | null }): Loadable<EventResponse> {
  const params = useMemo(() => {
    if (!query.id && !query.record) return null;
    const p = new URLSearchParams();
    if (query.id) p.set('id', query.id);
    if (query.record) p.set('record', query.record);
    return p;
  }, [query.id, query.record]);
  return useAuditQuery<EventResponse>('/event', params);
}

export function useCoverage(enabled: boolean): Loadable<CoverageResponse> {
  const params = useMemo(() => (enabled ? new URLSearchParams() : null), [enabled]);
  return useAuditQuery<CoverageResponse>('/coverage', params, { again: coveragePending });
}

/** A paged history: the first page for the filters, then "Load more". */
export function useEventPages(filters: AuditFilters | null, pageSize = 50) {
  const { user } = useAuth();
  const key = filters ? auditFiltersToParams(filters).toString() : '';
  const [state, setState] = useState<{
    key: string;
    rows: EventsResponse['rows'];
    people: EventsResponse['people'];
    nextCursor: string | null;
    scanned: number;
    partial: boolean;
    loading: boolean;
    error: string | null;
  }>({ key: '', rows: [], people: {}, nextCursor: null, scanned: 0, partial: false, loading: true, error: null });
  const [nonce, setNonce] = useState(0);

  const load = useCallback(
    async (cursor: string | null, signal?: AbortSignal) => {
      if (!filters) return;
      const params = auditFiltersToParams(filters);
      params.set('size', String(pageSize));
      if (cursor) params.set('cursor', cursor);
      setState((prev) => ({ ...(prev.key === key ? prev : { key, rows: [], people: {}, nextCursor: null, scanned: 0, partial: false }), loading: true, error: null }));
      try {
        const page = await auditGet<EventsResponse>('/events', params, signal);
        if (signal?.aborted) return;
        setState((prev) => {
          const base = prev.key === key && cursor ? prev : { rows: [] as EventsResponse['rows'], people: {}, scanned: 0 };
          return {
            key,
            rows: [...base.rows, ...page.rows],
            people: { ...base.people, ...page.people },
            nextCursor: page.nextCursor,
            scanned: (cursor ? base.scanned : 0) + page.scanned,
            partial: page.partial,
            loading: false,
            error: null,
          };
        });
      } catch (error) {
        if (signal?.aborted) return;
        setState((prev) => ({ ...prev, key, loading: false, error: error instanceof Error ? error.message : 'The request failed.' }));
      }
    },
    // `filters` is captured through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, pageSize],
  );

  useEffect(() => {
    if (!user || !filters) return;
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, user, nonce, load]);

  const current = state.key === key;
  return {
    rows: current ? state.rows : [],
    people: current ? state.people : {},
    hasMore: current && Boolean(state.nextCursor),
    partial: current && state.partial,
    scanned: current ? state.scanned : 0,
    loading: !current || state.loading,
    error: current ? state.error : null,
    loadMore: () => (state.nextCursor ? load(state.nextCursor) : undefined),
    reload: () => setNonce((n) => n + 1),
  };
}
