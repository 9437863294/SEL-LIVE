'use client';

/** The browser side of /api/project-dashboard: the projects to choose from, and one project's sections. */

import { useCallback, useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { auth } from '@/lib/firebase';
import type { RoiRules } from '@/lib/project-dashboard/roi';
import type { RoiChanges, RoiSettings } from '@/lib/project-dashboard/roi-settings';
import { SECTION_NAMES, type DashboardSections, type ProjectChoice, type SectionName } from '@/lib/project-dashboard/figures';
import { viewAsHeaders } from '@/lib/view-as';

/** The server's refusal, which asking again does not change. */
class RefusedError extends Error {}

async function ask<T>(path: string, signal?: AbortSignal, put?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const response = await fetch(`/api/project-dashboard/${path}`, {
    signal, cache: 'no-store', headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(put === undefined ? {} : { 'Content-Type': 'application/json' }), ...viewAsHeaders() },
    ...(put === undefined ? {} : { method: 'PUT', body: JSON.stringify(put) }),
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 403) throw new RefusedError(body.error || 'This is not open to you.');
  if (!response.ok) throw new Error(body.error || 'The request failed. Please try again.');
  return body;
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : 'The request failed. Please try again.');

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useProjectChoices(): Loaded<ProjectChoice[]> & { refused: boolean; reload: () => void } {
  const { user } = useAuth();
  // Its id, and not the object, which is made anew while the directory loads.
  const userId = user?.id;
  const [turn, setTurn] = useState(0);
  const [state, setState] = useState<{ key: string; data: ProjectChoice[] | null; error: string | null; refused: boolean }>({ key: '', data: null, error: null, refused: false });
  const key = userId ? `${userId}|${turn}` : '';
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    ask<{ projects: ProjectChoice[] }>('projects', stop.signal)
      .then(({ projects }) => !stop.signal.aborted && setState({ key, data: projects, error: null, refused: false }))
      .catch((error: unknown) => !stop.signal.aborted && setState({ key, data: null, error: reason(error), refused: error instanceof RefusedError }));
    return () => stop.abort();
  }, [key]);
  const reload = useCallback(() => setTurn((value) => value + 1), []);
  return { data: state.data, error: state.error, refused: state.refused, loading: state.key !== key || !key, reload };
}

type Answers = { [Name in SectionName]?: { turn: number; data: DashboardSections[Name] | null; error: string | null; /** When `data` was read. */ at: number | null } };
export type Sections = { [Name in SectionName]: Loaded<DashboardSections[Name]> };

/**
 * Every section of one project, asked for side by side: each shows as soon as it is there, and one
 * that fails takes nothing else with it. The figures on screen stay while they are read again.
 * `names` is for a page that shows some of them: give it one array that stays the same. `hasDays` asks for every day of the ROI.
 */
export function useProjectSections(projectId: string | null, names: readonly SectionName[] = SECTION_NAMES, hasDays = false): { sections: Sections; busy: boolean; /** When the oldest of the figures on screen was read. */ readAt: number | null; reload: () => void } {
  const { user } = useAuth();
  const userId = user?.id;
  const [turn, setTurn] = useState(0);
  const key = userId && projectId ? `${userId}|${projectId}` : '';
  const [state, setState] = useState<{ key: string; answers: Answers }>({ key: '', answers: {} });

  useEffect(() => {
    if (!key || !projectId) return;
    const stop = new AbortController();
    const put = (name: SectionName, data: unknown, error: string | null) => {
      if (stop.signal.aborted) return;
      setState((held) => {
        // Another project's figures never show while this one's are on their way.
        const answers = held.key === key ? held.answers : {};
        return { key, answers: { ...answers, [name]: { turn, data: data ?? answers[name]?.data ?? null, error, at: data ? Date.now() : answers[name]?.at ?? null } } };
      });
    };
    for (const name of names) {
      ask<unknown>(`${name}?project=${encodeURIComponent(projectId)}${hasDays ? '&days=1' : ''}`, stop.signal).then((data) => put(name, data, null), (error: unknown) => put(name, null, reason(error)));
    }
    return () => stop.abort();
  }, [key, projectId, turn, names, hasDays]);

  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const answers = state.key === key ? state.answers : {};
  const sections = Object.fromEntries(
    SECTION_NAMES.map((name) => [name, { data: answers[name]?.data ?? null, error: answers[name]?.error ?? null, loading: !answers[name] }]),
  ) as unknown as Sections;
  const times = names.flatMap((name) => answers[name]?.at ?? []);
  return { sections, readAt: times.length ? Math.min(...times) : null, busy: key !== '' && names.some((name) => answers[name]?.turn !== turn), reload };
}

/* ── ROI settings ────────────────────────────────────────────────────────────────────────────── */

export interface RoiSettingsAnswer {
  settings: RoiSettings;
  mayEdit: boolean;
  accounts: { id: string; name: string; pct: number | null }[];
  changed: { by: string; at: string } | null;
}

/** The module's settings. `version` goes up with every save, for a page to start again from what is stored. */
export function useRoiSettings(): Loaded<RoiSettingsAnswer> & { refused: boolean; version: number; reload: () => void; save: (changes: RoiChanges) => Promise<void> } {
  const { user } = useAuth();
  const userId = user?.id;
  const userName = user?.name ?? '';
  const [turn, setTurn] = useState(0);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string; data: RoiSettingsAnswer | null; error: string | null; refused: boolean }>({ key: '', data: null, error: null, refused: false });
  const key = userId ? `${userId}|${turn}` : '';
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    ask<RoiSettingsAnswer>('settings', stop.signal)
      .then((data) => !stop.signal.aborted && setState({ key, data, error: null, refused: false }))
      .catch((error: unknown) => !stop.signal.aborted && setState({ key, data: null, error: reason(error), refused: error instanceof RefusedError }));
    return () => stop.abort();
  }, [key]);
  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const save = useCallback(async (changes: RoiChanges) => {
    const { settings } = await ask<{ settings: RoiSettings }>('settings', undefined, changes);
    setState((held) => ({ ...held, data: held.data ? { ...held.data, settings, changed: { by: userName, at: new Date().toISOString() } } : null }));
    setVersion((value) => value + 1);
  }, [userName]);
  return { data: state.data, error: state.error, refused: state.refused, loading: state.key !== key || !key, version, reload, save };
}

/* ── ROI of every project, and of rules not saved yet ────────────────────────────────────────── */

export interface ReturnAnswer {
  data: DashboardSections['roi'] | null;
  error: string | null;
}
/** Projects read at one time: enough to be quick, few enough to leave the server for others. */
const AT_ONCE = 4;

/** The ROI of each project, a few at a time; each shows as soon as it is there. Give it one array that stays the same. */
export function useProjectReturns(projects: readonly ProjectChoice[]): { answers: ReadonlyMap<string, ReturnAnswer>; done: number; busy: boolean; reload: () => void } {
  const { user } = useAuth();
  const userId = user?.id;
  const [turn, setTurn] = useState(0);
  const key = userId ? `${userId}|${turn}|${projects.map((project) => project.id).join(',')}` : '';
  const [state, setState] = useState<{ key: string; answers: ReadonlyMap<string, ReturnAnswer> }>({ key: '', answers: new Map() });
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    const queue = projects.map((project) => project.id);
    const put = (id: string, answer: ReturnAnswer) => {
      if (!stop.signal.aborted) setState((held) => ({ key, answers: new Map(held.key === key ? held.answers : []).set(id, answer) }));
    };
    const read = async () => {
      for (let id = queue.shift(); id !== undefined && !stop.signal.aborted; id = queue.shift()) {
        const mine = id;
        await ask<DashboardSections['roi']>(`roi?project=${encodeURIComponent(mine)}`, stop.signal).then((data) => put(mine, { data, error: null }), (error: unknown) => put(mine, { data: null, error: reason(error) }));
      }
    };
    for (let reader = 0; reader < AT_ONCE; reader += 1) void read();
    return () => stop.abort();
  }, [key, projects]);
  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const answers = state.key === key ? state.answers : NONE;
  return { answers, done: answers.size, busy: answers.size < projects.length, reload };
}
const NONE: ReadonlyMap<string, ReturnAnswer> = new Map();

export interface RoiGlance {
  roiPct: number | null;
  interest: number;
  balance: number;
  after: number;
}
/** What rules that are not saved yet make of one project, asked for a moment after the last change to them. */
export function useRoiPreview(projectId: string | null, rules: RoiRules): Loaded<{ now: RoiGlance; then: RoiGlance }> {
  const wanted = JSON.stringify(rules);
  const key = projectId ? `${projectId}|${wanted}` : '';
  const [state, setState] = useState<{ key: string; data: { now: RoiGlance; then: RoiGlance } | null; error: string | null }>({ key: '', data: null, error: null });
  useEffect(() => {
    if (!projectId) return;
    const stop = new AbortController();
    const soon = setTimeout(() => {
      ask<{ now: RoiGlance; then: RoiGlance }>(`settings/preview?project=${encodeURIComponent(projectId)}&rules=${encodeURIComponent(wanted)}`, stop.signal)
        .then((data) => !stop.signal.aborted && setState({ key: `${projectId}|${wanted}`, data, error: null }))
        .catch((error: unknown) => !stop.signal.aborted && setState({ key: `${projectId}|${wanted}`, data: null, error: reason(error) }));
    }, 500);
    return () => {
      clearTimeout(soon);
      stop.abort();
    };
  }, [projectId, wanted]);
  // The figures on screen stay while the new ones are worked out, for the same project alone.
  const isHeld = projectId !== null && state.key.startsWith(`${projectId}|`);
  return { data: isHeld ? state.data : null, error: state.key === key ? state.error : null, loading: Boolean(key) && state.key !== key };
}
