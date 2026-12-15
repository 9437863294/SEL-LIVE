import { auditApiCellFilter, peopleFor, summaryPeriod } from '@/lib/audit/server/audit-summary-api';
import { auditError, auditRequest, json } from '@/lib/audit/server/audit-api';
import { auditModules, departmentMembers, loadDirectory } from '@/lib/audit/server/audit-viewer';
import { loadDaySummaries } from '@/lib/audit/server/audit-store';
import { combineSummaries } from '@/lib/audit/audit-summary';
import { describeReach } from '@/lib/audit/audit-permissions';

export const runtime = 'nodejs';

/**
 * Every figure of a dashboard for a period: totals, per module, per page, per person, per day —
 * for what the caller may see.
 *
 *   GET /api/application-update-status/summary?preset=today
 *   GET …?from=2026-12-01&to=2026-12-15&module=Expenses&page=/expenses&user=<id>&department=<name>
 *
 * `pending` lists finished days not counted yet (a long period's first load); ask again for them.
 */
export async function GET(request: Request) {
  try {
    const { viewer } = await auditRequest(request);
    const params = new URL(request.url).searchParams;
    const period = summaryPeriod(params);

    const department = params.get('department')?.trim() || null;
    const directory = await loadDirectory().catch(() => null);
    const departmentUsers = department && directory ? departmentMembers(directory, department) : null;

    const { days, pending } = await loadDaySummaries(period);
    const stats = combineSummaries(days, {
      from: period.from,
      to: period.to,
      allow: auditApiCellFilter(viewer, departmentUsers),
      module: params.get('module')?.trim() || null,
      pageRoute: params.has('page') ? (params.get('page') ?? '').trim() : null,
      userId: params.get('user')?.trim() || null,
      projectId: params.get('project')?.trim() || null,
    });

    // Registered modules this viewer could see activity in, active or not, for the module cards.
    const modules = auditModules()
      .filter((def) => viewer.rights.all || viewer.moduleAllowed(def.name) || stats.modules.some((m) => m.module === def.name))
      .map(({ id, name, permissionModule, route, registered }) => ({ id, name, permissionModule, route, registered }));

    return json({
      period,
      stats,
      pending,
      modules,
      people: peopleFor(directory, stats.users.map((u) => u.userId).concat(stats.last ? [stats.last.userId] : [])),
      departments: viewer.rights.all || viewer.rights.department ? directory?.departments ?? [] : [],
      reach: describeReach(viewer.rights),
      rights: viewer.rights,
    });
  } catch (error) {
    return auditError(error);
  }
}
