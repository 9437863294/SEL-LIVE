import { authenticateAccess } from '@/lib/access-control-server';
import { auditError, auditRequest, json, requireRight } from '@/lib/audit/server/audit-api';
import { peopleFor } from '@/lib/audit/server/audit-summary-api';
import { queryEvents, readAuditSettings, recordsTouched, storeRelayedEvent } from '@/lib/audit/server/audit-store';
import { departmentMembers, listRow, loadDirectory, presentEvent } from '@/lib/audit/server/audit-viewer';
import { decodeAuditCursor, parseAuditFilters } from '@/lib/audit/audit-query';

export const runtime = 'nodejs';

const PAGE_SIZES = new Set([25, 50, 100, 200]);

/**
 * The history: one page of events, newest first, for the filters and the caller's reach.
 *
 *   GET /api/application-update-status/events?from=&to=&module=&page=&user=&record=&type=&types=
 *       &status=&source=&project=&department=&q=&size=50&cursor=<nextCursor>
 *   GET …&view=records   the records those events touched, grouped, most recent first
 *
 * Rows carry no details or change values; /event loads one in full.
 */
export async function GET(request: Request) {
  try {
    const { viewer } = await auditRequest(request);
    const params = new URL(request.url).searchParams;
    const filters = parseAuditFilters(params);

    // Deleted records and failed activities are rights of their own, whichever screen asks.
    if (filters.actionType === 'DELETE' || filters.actionTypes?.includes('DELETE')) requireRight(viewer, 'viewDeleted');
    if (filters.status === 'failed') requireRight(viewer, 'failed');

    const [directory, settings] = await Promise.all([loadDirectory().catch(() => null), readAuditSettings()]);
    // A value search never looks into fields this viewer sees masked.
    const hiddenFields = viewer.rights.viewSensitive ? [] : settings.sensitiveFields;
    const departmentUsers = filters.department && directory ? departmentMembers(directory, filters.department) : null;

    if (params.get('view') === 'records') {
      const result = await recordsTouched(filters, viewer, hiddenFields);
      return json(result);
    }

    const rawCursor = params.get('cursor');
    const cursor = decodeAuditCursor(rawCursor);
    if (rawCursor && !cursor) return json({ error: 'The cursor is not valid.' }, 400);
    const size = Number(params.get('size'));
    const pageSize = PAGE_SIZES.has(size) ? size : 50;

    const page = await queryEvents(filters, viewer, { pageSize, cursor, departmentUserIds: departmentUsers, hiddenFields });
    const rows = page.rows.map((event) => listRow(presentEvent(event, viewer, settings.sensitiveFields)));
    return json({
      ...page,
      rows,
      people: peopleFor(directory, rows.map((row) => row.userId)),
    });
  } catch (error) {
    return auditError(error);
  }
}

/**
 * The relay: an event the browser logger could not write itself (`logUserActivity`), stored on the
 * Admin SDK under the verified caller. Any signed-in user may relay their own events, as any
 * signed-in user may write them directly; the identity in the body is ignored.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > 600_000) return json({ error: 'The event is too large.' }, 413);
    const body = (await request.json().catch(() => null)) as { event?: Record<string, unknown>; failure?: Record<string, unknown> } | null;
    if (!body?.event || typeof body.event !== 'object') return json({ error: 'No event was sent.' }, 400);
    const result = await storeRelayedEvent(
      { userId: context.userId, userName: context.userName, userEmail: context.userEmail, authUid: context.authUid },
      body.event,
      body.failure ?? null,
    );
    return json({ ok: true, result });
  } catch (error) {
    return auditError(error);
  }
}
