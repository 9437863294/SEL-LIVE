'use client';

/**
 * Sends Server Monitoring what this tab measured: when the tab is left, and every five minutes while
 * it is open. Draws nothing, and is silent when it cannot send. Off in development, where there is no
 * log to read it back from.
 */

import { usePathname } from 'next/navigation';
import { useReportWebVitals } from 'next/web-vitals';
import { useEffect, useRef } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { shortHash } from '@/lib/server-monitoring/app/short-hash';
import { VITALS_PATH } from '@/lib/server-monitoring/app/vitals';
import { currentSessionClient } from '@/lib/session-manager';

import { browserQueue, type Measure } from './browser-queue';

const EVERY_MS = 5 * 60_000;
const RATE = 'sel-monitoring-rate';
const DRAWN = 'sel-monitoring-drawn';
const ENABLED = process.env.NODE_ENV === 'production';

/** Drawn once for a tab: either all its measures are sent, or none. */
function drawn(): boolean {
  try {
    const rate = Number(localStorage.getItem(RATE) ?? 100);
    const held = sessionStorage.getItem(DRAWN) ?? String(Math.random() * 100);
    sessionStorage.setItem(DRAWN, held);
    return Number(held) < rate;
  } catch {
    // A browser that keeps nothing for the site.
    return true;
  }
}

function send(who: string | null): void {
  const beacon = browserQueue.take(currentSessionClient() === 'app' ? 'app' : 'web', who, drawn());
  if (!beacon) return;
  // `keepalive` lets it finish after the tab is gone.
  fetch(VITALS_PATH, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(beacon) })
    .then((response) => (response.ok ? (response.json() as Promise<{ sample?: number }>) : null))
    .then((answer) => typeof answer?.sample === 'number' && localStorage.setItem(RATE, String(answer.sample)))
    .catch(() => {});
}

/** Kept outside the component: the hook reports everything again to a function that changed. */
const report = (metric: Measure) => browserQueue.measure(metric);

export function BrowserTelemetry() {
  return ENABLED ? <Reporter /> : null;
}

function Reporter() {
  const pathname = usePathname();
  const { user } = useAuth();
  const who = useRef<string | null>(null);

  useReportWebVitals(report);
  useEffect(() => {
    who.current = user?.id ? shortHash(user.id) : null;
  }, [user?.id]);
  useEffect(() => {
    // The first address counts from the start of the load, so that its measures find it.
    if (pathname) browserQueue.open(pathname, performance.now());
  }, [pathname]);
  useEffect(() => {
    const leave = () => document.visibilityState === 'hidden' && send(who.current);
    const timer = setInterval(() => send(who.current), EVERY_MS);
    // The measures' own listeners report on the same event, but while it is still on its way down.
    document.addEventListener('visibilitychange', leave);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', leave);
    };
  }, []);
  return null;
}
