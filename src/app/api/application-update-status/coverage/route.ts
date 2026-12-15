import manifest from '@/lib/audit/audit-coverage-manifest.json';
import { combineSummaries } from '@/lib/audit/audit-summary';
import { auditModuleFor } from '@/lib/audit/audit-registry';
import { periodRange } from '@/lib/audit/audit-time';
import { auditError, auditRequest, json } from '@/lib/audit/server/audit-api';
import { failureStats, latestEvent, loadDaySummaries } from '@/lib/audit/server/audit-store';
import { auditModules } from '@/lib/audit/server/audit-viewer';

export const runtime = 'nodejs';

interface ManifestPage {
  route: string;
  file: string;
  writes: boolean;
  logs: boolean;
  collections: string[];
}

/** Which module a route belongs to: the registered module whose route is its longest prefix. */
const moduleOfRoute = (route: string, modules: ReturnType<typeof auditModules>) => {
  let best: { name: string; length: number } | null = null;
  for (const def of modules) {
    if (!def.route) continue;
    if ((route === def.route || route.startsWith(`${def.route}/`)) && (!best || def.route.length > best.length)) best = { name: def.name, length: def.route.length };
  }
  return best?.name ?? null;
};

/**
 * Audit coverage: how much of the application reaches the audit trail.
 *
 * Two sources. The code, read by `tools/audit-coverage/scan.mjs` into a committed manifest: every
 * page, whether it changes data, whether it logs. And the trail itself over the last 30 days:
 * which modules and pages produced events, names it holds that the registry does not know, failed
 * log writes, and the newest event.
 */
export async function GET(request: Request) {
  try {
    await auditRequest(request, 'coverage');
    const modules = auditModules();
    const pages = (manifest as { pages: ManifestPage[] }).pages;

    const period = periodRange('last30');
    const [{ days, pending }, failures, latest] = await Promise.all([
      loadDaySummaries(period),
      failureStats().catch(() => null),
      latestEvent().catch(() => null),
    ]);
    const recent = combineSummaries(days, { from: period.from, to: period.to });
    const seenRoutes = new Set(recent.pages.map((page) => page.route).filter(Boolean));
    const activeModules = new Set(recent.modules.map((m) => m.module));

    const pageRows = pages.map((page) => ({
      ...page,
      module: moduleOfRoute(page.route, modules),
      seen: seenRoutes.has(page.route),
    }));
    const writing = pageRows.filter((page) => page.writes);
    const pendingPages = writing.filter((page) => !page.logs);

    const unmapped = new Map<string, number>();
    pendingPages.forEach((page) => page.collections.forEach((name) => unmapped.set(name, (unmapped.get(name) ?? 0) + 1)));

    const moduleRows = modules.map((def) => {
      const own = pageRows.filter((page) => page.module === def.name);
      return {
        id: def.id,
        name: def.name,
        route: def.route,
        pages: own.length,
        writingPages: own.filter((page) => page.writes).length,
        auditedPages: own.filter((page) => page.writes && page.logs).length,
        pendingPages: own.filter((page) => page.writes && !page.logs).length,
        eventsLast30Days: recent.modules.find((m) => m.module === def.name)?.counts.total ?? 0,
      };
    });

    const unregistered = recent.modules
      .filter((m) => !auditModuleFor(m.module, modules).registered)
      .map((m) => ({ name: m.module, events: m.counts.total }));

    return json({
      totals: {
        modules: modules.length,
        modulesWithActivity: modules.filter((def) => activeModules.has(def.name)).length,
        pages: pageRows.length,
        writingPages: writing.length,
        auditedPages: writing.length - pendingPages.length,
        pendingPages: pendingPages.length,
        pagesSeen: pageRows.filter((page) => page.seen).length,
        unmappedCollections: unmapped.size,
        failuresLast30Days: failures?.last30Days ?? null,
      },
      modules: moduleRows,
      pending: pendingPages.map(({ route, file, module, collections }) => ({ route, file, module, collections })),
      unmappedCollections: [...unmapped.entries()].map(([name, pages]) => ({ name, pages })).sort((a, b) => b.pages - a.pages || a.name.localeCompare(b.name)),
      unregistered,
      lastFailure: failures?.last ?? null,
      lastEvent: latest ? { at: latest.at, module: latest.module, action: latest.action, userName: latest.userName, id: latest.id } : null,
      period,
      countingDaysPending: pending.length,
    });
  } catch (error) {
    return auditError(error);
  }
}
