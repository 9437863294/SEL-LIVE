'use client';

import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';

/**
 * Calling the HR module's Admin-SDK routes (/api/hr/*) from a screen: the signed-in user's ID token
 * goes with every call, and a refusal comes back as an Error carrying the route's own message.
 */

async function authHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('You are signed out. Sign in again.');
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

/** A JSON call to an HR route. GET when there is no body, POST with one, unless `method` says. */
export async function hrApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; fallback?: string } = {},
): Promise<T> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const response = await fetch(path, {
    method,
    headers: { ...(await authHeader()), ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(payload.error || options.fallback || 'Something went wrong. Try again.');
  return payload as T;
}

/** What `GET /api/hr/ai/status` says: the Claude key is set, and which AI features are on. */
export interface HrAiStatus {
  configured: boolean;
  resumeScanning: boolean;
  jdDrafting: boolean;
  resumeAnalysis: boolean;
  screeningQuestionDrafting: boolean;
}

const NO_AI: HrAiStatus = { configured: false, resumeScanning: false, jdDrafting: false, resumeAnalysis: false, screeningQuestionDrafting: false };

let cached: { at: number; promise: Promise<HrAiStatus> } | null = null;

/** The AI status, shared by every screen for a minute. Never throws: a failure reads as "no AI". */
export function loadHrAiStatus(force = false): Promise<HrAiStatus> {
  if (!force && cached && Date.now() - cached.at < 60_000) return cached.promise;
  const promise = hrApi<HrAiStatus>('/api/hr/ai/status').catch(() => NO_AI);
  cached = { at: Date.now(), promise };
  return promise;
}

/** The AI status for a screen; `null` while it loads. Pass a changing `refreshKey` to read it again. */
export function useHrAiStatus(refreshKey?: unknown): HrAiStatus | null {
  const [status, setStatus] = useState<HrAiStatus | null>(null);
  useEffect(() => {
    let live = true;
    loadHrAiStatus(refreshKey !== undefined).then(value => {
      if (live) setStatus(value);
    });
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return status;
}
