import 'server-only';

/**
 * Where browsers leave what they measured (POST /api/server-monitoring/vitals). Open to anybody,
 * signed in or not, so it believes nothing: the size, every field, every name and every number are
 * checked, addresses become route names, and one caller can only send so much. What passes becomes
 * one log line written here from known fields — no text of the caller's ever reaches the log.
 */

import { after } from 'next/server';

import type { BrowserLine } from '../app/lines';
import { UNMATCHED, kindOf, routeOf } from '../app/route-match';
import { setTelemetry, telemetryAge, telemetryNow } from '../app/telemetry-config';
import { BEACON_MAX_BYTES, agentOf, readBeacon } from '../app/vitals';
import { knownRoutes } from './known-routes';
import { loadSettings } from './store';

const MINUTE = 60_000;
/** A whole office shares one address, so one address may send a good deal. */
export const PER_ADDRESS = 240;
export const PER_INSTANCE = 1500;
const ADDRESSES_KEPT = 2000;
const SETTINGS_FOR = 10 * MINUTE;

let minute = 0;
let all = 0;
const callers = new Map<string, number>();
export const forgetCallers = (): void => {
  minute = 0;
};

/** Counted in memory, for this instance: a count in the database would cost more than the abuse. */
export function mayWrite(address: string, now: number): boolean {
  if (Math.floor(now / MINUTE) !== minute) {
    minute = Math.floor(now / MINUTE);
    all = 0;
    callers.clear();
  }
  if (!callers.has(address) && callers.size >= ADDRESSES_KEPT) return false;
  const count = (callers.get(address) ?? 0) + 1;
  callers.set(address, count);
  // What one caller is refused must not use up what the others may send.
  if (count > PER_ADDRESS) return false;
  all += 1;
  return all <= PER_INSTANCE;
}

const answer = (status: number, body: object | null = null, headers: Record<string, string> = {}) =>
  new Response(body && JSON.stringify(body), { status, headers: { 'Cache-Control': 'no-store', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } });

/** The body, given up on as soon as it is longer than it may be, whatever its header claims. */
async function readShort(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > BEACON_MAX_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString('utf8');
    size += value.length;
    if (size > BEACON_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
}

export async function receiveVitals(request: Request, write: (line: string) => void = (line) => void process.stdout.write(line)): Promise<Response> {
  try {
    const now = Date.now();
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return answer(403);
    // Google's front end writes the last two, the caller's and its own; anything before is the caller's word.
    const address = (request.headers.get('x-forwarded-for') ?? '').split(',').map((part) => part.trim()).filter(Boolean).slice(-2)[0] ?? 'unknown';
    if (!mayWrite(address, now)) return answer(429, null, { 'Retry-After': '60' });
    const text = await readShort(request);
    if (text === null) return answer(413);
    let input: unknown = null;
    try {
      input = JSON.parse(text);
    } catch {
      return answer(400);
    }
    const beacon = readBeacon(input);
    if (!beacon) return answer(400);

    if (telemetryAge(now) > SETTINGS_FOR) {
      // Taken as read until it is, so that a slow database is asked once and not by every browser.
      setTelemetry(telemetryNow(), now);
      after(async () => setTelemetry((await loadSettings()).telemetry, Date.now()));
    }
    // Without the list of routes an address is the caller's word, and nothing of it is written.
    const match = knownRoutes();
    const known = (path: string) => (match && kindOf(path) === 'page' ? routeOf(path, match) : UNMATCHED);
    const line: BrowserLine = {
      selMonitoring: 'browser',
      client: beacon.client,
      who: beacon.who,
      ...agentOf(request.headers.get('user-agent') ?? ''),
      version: process.env.K_REVISION ?? null,
      pages: beacon.pages.map(({ path, views }): BrowserLine['pages'][number] => [known(path), views]).filter(([route]) => route !== UNMATCHED),
      vitals: beacon.vitals.map(({ path, vital, value }): BrowserLine['vitals'][number] => [known(path), vital, value]).filter(([route]) => route !== UNMATCHED),
      signIns: [beacon.signIns.ok, beacon.signIns.failed],
    };
    // Only on Cloud Run is there a log that is read back.
    if (process.env.K_SERVICE && (line.pages.length || line.vitals.length || line.signIns.some(Boolean))) write(`${JSON.stringify({ severity: 'INFO', message: 'Monitoring: browser figures', ...line })}\n`);
    return answer(200, { sample: telemetryNow().browserPercent });
  } catch {
    return answer(400);
  }
}
