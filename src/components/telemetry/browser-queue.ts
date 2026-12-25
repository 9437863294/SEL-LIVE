/**
 * What one tab measured and has not sent yet, for Server Monitoring: how often which address was
 * opened, page-speed measures, and sign-ins that failed. Addresses go without their query; the server
 * turns them into route names. Nothing on the page, typed or read, is looked at.
 */

import { BEACON_MAX_PAGES, BEACON_MAX_VITALS, VITALS, type Beacon, type Vital } from '@/lib/server-monitoring/app/vitals';

export interface Measure {
  id: string;
  name: string;
  value: number;
  entries?: ReadonlyArray<{ startTime?: number }>;
}

const address = (path: string): string | null => {
  const plain = path.replace(/[?#].*$/, '');
  return plain.length <= 300 && /^\/[^\s\\]*$/.test(plain) ? plain : null;
};

export class BrowserQueue {
  private pages = new Map<string, number>();
  private vitals = new Map<string, Beacon['vitals'][number]>();
  private sent = new Set<string>();
  private failed = 0;
  /** Which address was open since when, in the tab's own time. */
  private history: Array<{ since: number; path: string }> = [];

  open(path: string, now: number): void {
    const plain = address(path);
    if (!plain || this.history.at(-1)?.path === plain) return;
    this.history = [...this.history.slice(-49), { since: now, path: plain }];
    if (this.pages.has(plain) || this.pages.size < BEACON_MAX_PAGES) this.pages.set(plain, Math.min(500, (this.pages.get(plain) ?? 0) + 1));
  }

  /** A slow click belongs to the page it happened on, not to the one the tab first opened. */
  measure({ id, name, value, entries }: Measure): void {
    const vital = VITALS.find((item): item is Vital => item === name);
    if (!vital || !Number.isFinite(value) || value < 0 || this.sent.has(id)) return;
    const at = entries?.at(-1)?.startTime ?? 0;
    const path = (this.history.findLast((item) => item.since <= at) ?? this.history[0])?.path;
    if (path && (this.vitals.has(id) || this.vitals.size < BEACON_MAX_VITALS)) this.vitals.set(id, { path, vital, value });
  }

  signInFailed(): void {
    this.failed = Math.min(20, this.failed + 1);
  }

  /** Everything not sent yet, once. Null when there is nothing. */
  take(client: Beacon['client'], who: string | null, withVitals: boolean): Beacon | null {
    const beacon: Beacon = { client, who, pages: [...this.pages].map(([path, views]) => ({ path, views })), vitals: withVitals ? [...this.vitals.values()] : [], signIns: { ok: 0, failed: this.failed } };
    for (const id of this.vitals.keys()) this.sent.add(id);
    this.pages.clear();
    this.vitals.clear();
    this.failed = 0;
    return beacon.pages.length || beacon.vitals.length || beacon.signIns.failed ? beacon : null;
  }
}

export const browserQueue = new BrowserQueue();
/** Only that a sign-in failed: not whose, nor why. */
export const noteFailedSignIn = (): void => browserQueue.signInFailed();
