import {
  accessErrorResponse,
  authenticateAccess,
  requireAccess,
} from '@/lib/access-control-server';
import { WINDOWS_AGENT_RESOURCES, resolveActivityScope } from '@/lib/windows-agent-permissions';
import { loadWindowsAgentSettings } from '@/lib/windows-agent-server';
import { reportCalls } from '@/lib/work-calls-server';

export const runtime = 'nodejs';

/** The longest period one request may cover. */
const MAX_DAYS = 92;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day as milliseconds, or NaN for anything that is not one — "2026-02-31" included. */
function dayStart(value: string): number {
  const ms = DAY.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value ? Number.NaN : ms;
}

/**
 * GET /api/work-calls/report?from=2026-12-01&to=2026-12-27 — calls per employee.
 *
 * `Reports / View` opens it; whose calls it holds is the caller's activity scope, as on every
 * other report of the module: everybody, their departments, or only their own.
 */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, WINDOWS_AGENT_RESOURCES.reports, 'View');

    const url = new URL(request.url);
    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    const days = Math.round((dayStart(to) - dayStart(from)) / 86_400_000) + 1;
    if (!Number.isFinite(days) || days < 1) {
      return Response.json({ error: 'Choose a first and a last day, in that order.' }, { status: 400 });
    }
    if (days > MAX_DAYS) {
      return Response.json({ error: `Choose ${MAX_DAYS} days or fewer.` }, { status: 400 });
    }

    const settings = await loadWindowsAgentSettings();
    const scope = resolveActivityScope({
      userId: context.userId,
      userName: context.userName,
      permissions: context.access,
      departmentIds: context.departmentIds,
      teamUserIds: [],
      selfViewEnabled: settings.employeeSelfViewEnabled,
    });

    return Response.json(await reportCalls({ scope, from, to }), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return Response.json({ error: message }, { status });
  }
}
