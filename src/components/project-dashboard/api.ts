'use client';

/** The browser side of /api/project-dashboard: the projects to choose from, and one project's sections. */

import { useCallback, useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { auth } from '@/lib/firebase';
import { SECTION_NAMES, type DashboardSections, type ProjectChoice, type SectionName } from '@/lib/project-dashboard/figures';
import { viewAsHeaders } from '@/lib/view-as';

/** The server's refusal, which asking again does not change. */
class RefusedError extends Error {}

async function ask<T>(path: string, signal: AbortSignal): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const response = await fetch(`/api/project-dashboard/${path}`, { signal, cache: 'no-store', headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...viewAsHeaders() } });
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
 */
export function useProjectSections(projectId: string | null): { sections: Sections; busy: boolean; /** When the oldest of the figures on screen was read. */ readAt: number | null; reload: () => void } {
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
    for (const name of SECTION_NAMES) {
      ask<unknown>(`${name}?project=${encodeURIComponent(projectId)}`, stop.signal).then((data) => put(name, data, null), (error: unknown) => put(name, null, reason(error)));
    }
    return () => stop.abort();
  }, [key, projectId, turn]);

  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const answers = state.key === key ? state.answers : {};
  const sections = Object.fromEntries(
    SECTION_NAMES.map((name) => [name, { data: answers[name]?.data ?? null, error: answers[name]?.error ?? null, loading: !answers[name] }]),
  ) as unknown as Sections;
  const times = SECTION_NAMES.flatMap((name) => answers[name]?.at ?? []);
  return { sections, readAt: times.length ? Math.min(...times) : null, busy: key !== '' && SECTION_NAMES.some((name) => answers[name]?.turn !== turn), reload };
}
