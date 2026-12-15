/**
 * Daily summaries, and the dashboard figures built from them.
 *
 * Counting events by scanning the log on every dashboard load would read the whole collection
 * over and over. Instead each IST day is counted once into a `DaySummary` of cells — one per
 * person × module × page × project — and stored. A dashboard reads one small document per day and
 * sums the cells it is allowed to see (`combineSummaries`), so the same stored day serves somebody
 * who may see only their own work and somebody who may see everything.
 *
 * Pure: the server store does the reading and writing.
 */

import { headlineCounts } from './audit-actions.ts';
import { moduleSlug } from './audit-registry.ts';
import {
  AUDIT_SCHEMA_VERSION,
  type ActionType,
  type Counts,
  type DaySummary,
  type DayStat,
  type LastActivity,
  type ModuleStat,
  type PageStat,
  type RangeStats,
  type SummaryCell,
  type TypeCounts,
  type UserStat,
} from './audit-types.ts';

/** What summarising needs of an event — a subset of `AuditEvent`. */
export interface SummaryInput {
  id: string;
  userId: string;
  userName: string | null;
  module: string;
  pageRoute: string | null;
  projectId: string | null;
  actionType: ActionType;
  status: 'success' | 'failed';
  at: number;
  action: string;
}

const cellKey = (u: string, m: string, p: string, j: string) => `${u}\u0000${m}\u0000${p}\u0000${j}`;

/** One day's events as cells. Events may arrive in any order. */
export function summarizeDay(day: string, events: readonly SummaryInput[], computedAt: number = Date.now()): DaySummary {
  const cells = new Map<string, SummaryCell>();
  const names = new Map<string, string>();
  for (const ev of events) {
    const p = ev.pageRoute ?? '';
    const j = ev.projectId ?? '';
    const key = cellKey(ev.userId, ev.module, p, j);
    let cell = cells.get(key);
    if (!cell) {
      cell = { u: ev.userId, m: ev.module, p, j, n: 0, t: {}, f: 0, la: 0, lx: '', le: '' };
      cells.set(key, cell);
    }
    cell.n += 1;
    cell.t[ev.actionType] = (cell.t[ev.actionType] ?? 0) + 1;
    if (ev.status === 'failed') cell.f += 1;
    if (ev.at >= cell.la) {
      cell.la = ev.at;
      cell.lx = ev.action.slice(0, 120);
      cell.le = ev.id;
    }
    if (ev.userName && !names.has(ev.userId)) names.set(ev.userId, ev.userName.slice(0, 120));
  }
  return {
    day,
    schemaVersion: AUDIT_SCHEMA_VERSION,
    computedAt,
    eventCount: events.length,
    cells: [...cells.values()],
    names: [...names.entries()],
  };
}

/** Whether a stored summary can be used as it is: right shape, current version. */
export function isUsableSummary(value: unknown): value is DaySummary {
  const v = value as DaySummary | null;
  return Boolean(v && typeof v.day === 'string' && Array.isArray(v.cells) && v.schemaVersion === AUDIT_SCHEMA_VERSION);
}

/** Rough stored size, to keep a day under Firestore's 1 MiB document limit. */
export const summaryBytes = (summary: DaySummary): number => JSON.stringify(summary).length;

export const emptyCounts = (): Counts => ({ total: 0, failed: 0, byType: {} });

const addTypes = (into: TypeCounts, from: TypeCounts) => {
  for (const [type, n] of Object.entries(from) as Array<[ActionType, number]>) into[type] = (into[type] ?? 0) + n;
};

const addCell = (counts: Counts, cell: SummaryCell) => {
  counts.total += cell.n;
  counts.failed += cell.f;
  addTypes(counts.byType, cell.t);
};

const later = (current: LastActivity | null, cell: SummaryCell, names: Map<string, string>): LastActivity | null => {
  if (current && current.at >= cell.la) return current;
  return { at: cell.la, userId: cell.u, userName: names.get(cell.u) ?? null, module: cell.m, route: cell.p, action: cell.lx, eventId: cell.le };
};

export interface CombineOptions {
  from: string;
  to: string;
  /** The viewer's access, applied to every cell. */
  allow?: (cell: SummaryCell) => boolean;
  /** Narrow to one module (canonical name), page route, person or project. */
  module?: string | null;
  pageRoute?: string | null;
  userId?: string | null;
  projectId?: string | null;
}

/** Days of cells → every figure a dashboard shows, for what the viewer may see. */
export function combineSummaries(days: readonly DaySummary[], options: CombineOptions): RangeStats {
  const names = new Map<string, string>();
  days.forEach((day) => day.names.forEach(([id, name]) => names.set(id, name)));

  const totals = emptyCounts();
  let last: LastActivity | null = null;
  const modules = new Map<string, { stat: ModuleStat; users: Set<string>; pages: Set<string> }>();
  const pages = new Map<string, { stat: PageStat; users: Set<string> }>();
  const users = new Map<string, { stat: UserStat; modules: Set<string> }>();
  const dayStats: DayStat[] = [];

  for (const day of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    const dayCounts = emptyCounts();
    for (const cell of day.cells) {
      if (options.allow && !options.allow(cell)) continue;
      if (options.module && cell.m !== options.module) continue;
      if (options.pageRoute !== undefined && options.pageRoute !== null && cell.p !== options.pageRoute) continue;
      if (options.userId && cell.u !== options.userId) continue;
      if (options.projectId && cell.j !== options.projectId) continue;

      addCell(totals, cell);
      addCell(dayCounts, cell);
      last = later(last, cell, names);

      let mod = modules.get(cell.m);
      if (!mod) {
        mod = { stat: { module: cell.m, moduleId: moduleSlug(cell.m), counts: emptyCounts(), users: 0, pages: 0, last: null }, users: new Set(), pages: new Set() };
        modules.set(cell.m, mod);
      }
      addCell(mod.stat.counts, cell);
      mod.users.add(cell.u);
      if (cell.p) mod.pages.add(cell.p);
      mod.stat.last = later(mod.stat.last, cell, names);

      const pageKey = `${cell.m}\u0000${cell.p}`;
      let page = pages.get(pageKey);
      if (!page) {
        page = { stat: { module: cell.m, moduleId: moduleSlug(cell.m), route: cell.p, counts: emptyCounts(), users: 0, last: null }, users: new Set() };
        pages.set(pageKey, page);
      }
      addCell(page.stat.counts, cell);
      page.users.add(cell.u);
      page.stat.last = later(page.stat.last, cell, names);

      let user = users.get(cell.u);
      if (!user) {
        user = { stat: { userId: cell.u, name: names.get(cell.u) ?? null, counts: emptyCounts(), modules: 0, last: null }, modules: new Set() };
        users.set(cell.u, user);
      }
      addCell(user.stat.counts, cell);
      user.modules.add(cell.m);
      user.stat.last = later(user.stat.last, cell, names);
    }
    dayStats.push({ day: day.day, counts: dayCounts });
  }

  const byTotal = <T extends { counts: Counts; last: LastActivity | null }>(a: T, b: T) =>
    b.counts.total - a.counts.total || (b.last?.at ?? 0) - (a.last?.at ?? 0);

  return {
    from: options.from,
    to: options.to,
    totals,
    activeUsers: users.size,
    activeModules: modules.size,
    last,
    modules: [...modules.values()].map(({ stat, users: u, pages: p }) => ({ ...stat, users: u.size, pages: p.size })).sort(byTotal),
    pages: [...pages.values()].map(({ stat, users: u }) => ({ ...stat, users: u.size })).sort(byTotal),
    users: [...users.values()].map(({ stat, modules: m }) => ({ ...stat, modules: m.size })).sort(byTotal),
    days: dayStats,
  };
}

/** The dashboard's headline figures for a set of counts. */
export function headlineOf(counts: Counts) {
  const { added, updated, deleted } = headlineCounts(counts.byType);
  return {
    total: counts.total,
    added,
    updated,
    deleted,
    restored: counts.byType.RESTORE ?? 0,
    approvals: (counts.byType.APPROVE ?? 0) + (counts.byType.VERIFY ?? 0),
    failed: counts.failed,
  };
}
