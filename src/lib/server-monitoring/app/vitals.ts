/** Page speed as browsers measure it: the five measures, their limits, and what a browser may send. */

import { VITALS_PATH, pathOf } from './route-match.ts';

export { VITALS_PATH };

export const VITALS = ['LCP', 'INP', 'CLS', 'TTFB', 'FCP'] as const;
export type Vital = (typeof VITALS)[number];
export type Rating = 'good' | 'fair' | 'poor';

/** Good up to the first, poor above the second: https://web.dev/articles/vitals. CLS has no unit. */
export const VITAL_LIMITS: Record<Vital, readonly [number, number]> = { LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], TTFB: [800, 1800], FCP: [1800, 3000] };
export const VITAL_NAMES: Record<Vital, string> = { LCP: 'Largest Contentful Paint', INP: 'Interaction to Next Paint', CLS: 'Cumulative Layout Shift', TTFB: 'Time to First Byte', FCP: 'First Contentful Paint' };
export const VITAL_MEANING: Record<Vital, string> = {
  LCP: 'How long until the largest thing on the page was there.',
  INP: 'How long the page took to react to a click, tap or key.',
  CLS: 'How much the page jumped while it loaded. It has no unit; less is better.',
  TTFB: 'How long until the first of the page arrived.',
  FCP: 'How long until the first text or picture was there.',
};
const HIGHEST: Record<Vital, number> = { LCP: 120_000, INP: 60_000, CLS: 20, TTFB: 120_000, FCP: 120_000 };
export const ratingOf = (vital: Vital, value: number): Rating => (value <= VITAL_LIMITS[vital][0] ? 'good' : value <= VITAL_LIMITS[vital][1] ? 'fair' : 'poor');

export type Device = 'Desktop' | 'Mobile' | 'Tablet';
/** The same families `parseUserAgent` of the session list names; no version, no operating system. */
export function agentOf(agent: string): { device: Device; browser: string } {
  const browser = /Edg(?:A|iOS)?\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /SamsungBrowser\//.test(agent) ? 'Samsung Internet' : /(?:Chrome|CriOS)\//.test(agent) ? 'Chrome' : /(?:Firefox|FxiOS)\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : 'Other';
  const device: Device = /iPad/.test(agent) || (/Android/.test(agent) && !/Mobile/.test(agent)) ? 'Tablet' : /iPhone|Android/.test(agent) ? 'Mobile' : 'Desktop';
  return { device, browser };
}

/** What one browser sends: addresses opened, measures, and sign-ins tried. Nothing else is accepted. */
export interface Beacon {
  /** The installed app or a browser. */
  client: 'app' | 'web';
  /** A one-way mark of the signed-in person; absent before sign-in. */
  who: string | null;
  pages: Array<{ path: string; views: number }>;
  vitals: Array<{ path: string; vital: Vital; value: number }>;
  signIns: { ok: number; failed: number };
}

export const BEACON_MAX_BYTES = 8 * 1024;
export const BEACON_MAX_PAGES = 25;
export const BEACON_MAX_VITALS = 40;

const only = (value: object, allowed: readonly string[]) => Object.keys(value).every((key) => allowed.includes(key));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown, max: number): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
const address = (value: unknown): string | null => (typeof value === 'string' && value.length <= 300 && /^\/[^?#\s\\]*$/.test(value) ? pathOf(value) : null);

/** The beacon, or null when anything in it is not as it must be: one wrong field refuses it whole. */
export function readBeacon(input: unknown): Beacon | null {
  if (!isRecord(input) || !only(input, ['client', 'who', 'pages', 'vitals', 'signIns'])) return null;
  const { client, who = null, pages = [], vitals = [], signIns = { ok: 0, failed: 0 } } = input;
  if (client !== 'app' && client !== 'web') return null;
  if (who !== null && !(typeof who === 'string' && /^[0-9a-f]{16}$/.test(who))) return null;
  if (!Array.isArray(pages) || pages.length > BEACON_MAX_PAGES || !Array.isArray(vitals) || vitals.length > BEACON_MAX_VITALS) return null;
  if (!isRecord(signIns) || !only(signIns, ['ok', 'failed']) || !whole(signIns.ok, 20) || !whole(signIns.failed, 20)) return null;
  const out: Beacon = { client, who, pages: [], vitals: [], signIns: { ok: signIns.ok, failed: signIns.failed } };
  for (const item of pages) {
    if (!isRecord(item) || !only(item, ['path', 'views'])) return null;
    const path = address(item.path);
    if (!path || !whole(item.views, 500) || !item.views) return null;
    out.pages.push({ path, views: item.views });
  }
  for (const item of vitals) {
    if (!isRecord(item) || !only(item, ['path', 'vital', 'value'])) return null;
    const path = address(item.path);
    const vital = VITALS.find((name) => name === item.vital);
    if (!path || !vital || typeof item.value !== 'number' || !Number.isFinite(item.value) || item.value < 0 || item.value > HIGHEST[vital]) return null;
    out.vitals.push({ path, vital, value: Math.round(item.value * (vital === 'CLS' ? 10_000 : 1)) / (vital === 'CLS' ? 10_000 : 1) });
  }
  return out.pages.length || out.vitals.length || out.signIns.ok || out.signIns.failed ? out : null;
}
