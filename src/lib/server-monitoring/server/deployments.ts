import 'server-only';

/** Deployments of a service: Cloud Run's revisions, with the App Hosting build each came from, and before and after. */

import type { Point } from '../aggregate';
import { slips, type Side, type Slip } from '../ops/compare';
import { DAY_MS, HOUR_MS, floorHour } from '../time';
import type { BuildInfo } from './google';
import { loadStretch } from './loader';
import { readCopy, type Copy } from './ops-sync';
import { frame, type Frame } from './views';

export interface Deployment {
  /** The revision, else the build. */
  id: string;
  build: string | null;
  revision: string | null;
  at: number | null;
  status: 'live' | 'ready' | 'failed' | 'building' | 'unknown';
  commit: string | null;
  message: string | null;
  author: string | null;
  /** Milliseconds the build took. */
  took: number | null;
  /** Per cent of the requests it gets now. */
  traffic: number;
  error: string | null;
}

/** "sel-live-build-2026-12-24-003" is the revision of "build-2026-12-24-003". */
export function deploymentsOf(f: Frame, builds: readonly BuildInfo[]): Deployment[] {
  const config = f.service?.config;
  const left = new Map(builds.map((build) => [build.id, build]));
  const out = (config?.revisions ?? []).map((revision): Deployment => {
    const build = [...left.values()].find((item) => revision.name.endsWith(item.id));
    if (build) left.delete(build.id);
    const traffic = config?.traffic?.[revision.name] ?? 0;
    return { id: revision.name, build: build?.id ?? null, revision: revision.name, at: revision.createdAt, status: revision.ready === false ? 'failed' : traffic > 0 ? 'live' : revision.ready ? 'ready' : 'unknown', commit: build?.commit ?? null, message: build?.message ?? null, author: build?.author ?? null, took: tookOf(build), traffic, error: build?.error ?? null };
  });
  // A build without a revision of its own failed, is still being made, or is older than the revisions kept.
  const oldest = Math.min(...out.map((item) => item.at ?? Infinity));
  for (const build of left.values()) {
    const state = `${build.state} ${build.run?.status ?? ''}`;
    const failed = /FAIL|ERROR|TIMEOUT|CANCEL/.test(state);
    if (!failed && (build.createdAt ?? 0) < oldest) continue;
    out.push({ id: build.id, build: build.id, revision: null, at: build.createdAt, status: failed ? 'failed' : /BUILD|WORKING|QUEUED|PENDING/.test(state) ? 'building' : 'unknown', commit: build.commit, message: build.message, author: build.author, took: tookOf(build), traffic: 0, error: build.error });
  }
  return out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}
const tookOf = (build: BuildInfo | undefined): number | null => (build?.run?.startedAt && build.run.finishedAt ? build.run.finishedAt - build.run.startedAt : null);

export async function loadDeployments(query: URLSearchParams, now: number): Promise<{ f: Frame; copy: Copy<BuildInfo[]>; list: Deployment[] }> {
  const f = await frame(query, now);
  const copy = f.service ? await readCopy<BuildInfo[]>('deployments', f.service.project) : { data: null, at: null, error: null };
  return { f, copy, list: deploymentsOf(f, copy.data ?? []) };
}

const LONGEST = DAY_MS;
export interface Comparison {
  before: Side;
  after: Side;
  slips: Slip[];
  /** Another deployment cut the time after this one, or the time before it. */
  short: boolean;
}
const sideOf = (point: Point, from: number, to: number): Side => ({ from, to, requests: point.requests ?? 0, errors: point.s5 ?? 0, avg: point.avg, p95: point.p95, p99: point.p99, cpu: point.cpu, memory: point.memory, database: point.reads, instances: point.instances });
/** The same length of time on either side: a day, or as long as it is since, or until the next one. Whole hours only, without the hour of the change. */
export async function compareAround(f: Frame, list: readonly Deployment[], id: string): Promise<Comparison | null> {
  const live = list.filter((item) => item.revision && item.status !== 'failed' && item.at !== null).sort((a, b) => a.at! - b.at!);
  const i = live.findIndex((item) => item.id === id);
  if (i < 0) return null;
  const [start, end] = [floorHour(live[i].at!), floorHour(live[i].at!) + HOUR_MS];
  const until = Math.min(live[i + 1]?.at ?? Infinity, f.now);
  const room = Math.min(floorHour(until) - end, start - (live[i - 1]?.at ? floorHour(live[i - 1].at!) + HOUR_MS : -Infinity), start - (f.checkpoint.dataFrom ?? start), LONGEST);
  if (room < HOUR_MS) return null;
  const side = async (from: number): Promise<Side> => {
    const { point } = await loadStretch(f.scope, from, from + room, 'hour', f.recent, f.checkpoint.dataFrom);
    return sideOf(point, from, from + room);
  };
  const [before, after] = await Promise.all([side(start - room), side(end)]);
  return { before, after, slips: slips(before, after), short: room < LONGEST };
}

export async function newestSlips(service: string, now: number): Promise<{ version: string; slips: Slip[] } | null> {
  const { f, list } = await loadDeployments(new URLSearchParams({ range: '24h', service }), now);
  const newest = list.find((item) => item.revision && item.at !== null && item.status !== 'failed');
  const found = newest && (await compareAround(f, list, newest.id));
  if (!newest || !found) return null;
  if (!found.short || !found.slips.length) return { version: newest.id, slips: found.slips };
  // Under a day, morning stands against night: only what is worse than the same hours of the day before counts.
  const { from, to } = found.after;
  if (to - from < 2 * HOUR_MS) return null;
  const { point } = await loadStretch(f.scope, from - DAY_MS, to - DAY_MS, 'hour', f.recent, f.checkpoint.dataFrom);
  const worse = new Set(slips(sideOf(point, from - DAY_MS, to - DAY_MS), found.after).map((slip) => slip.what));
  return { version: newest.id, slips: found.slips.filter((slip) => worse.has(slip.what)) };
}
