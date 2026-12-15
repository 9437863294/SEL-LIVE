import { auditError, auditRequest, json } from '@/lib/audit/server/audit-api';
import { peopleFor } from '@/lib/audit/server/audit-summary-api';
import { eventById, readAuditSettings, recordEvents } from '@/lib/audit/server/audit-store';
import { loadDirectory, presentEvent, visibleToViewer } from '@/lib/audit/server/audit-viewer';

export const runtime = 'nodejs';

/**
 * One event in full — its field-level changes and details — and the lifecycle of the record it
 * touched (every event of that record the caller may see, oldest first, with their changes).
 *
 *   GET /api/application-update-status/event?id=<event id>
 *   GET /api/application-update-status/event?record=<record id or reference>
 *
 * An event the caller may not see answers 404, exactly like one that does not exist.
 */
export async function GET(request: Request) {
  try {
    const { viewer } = await auditRequest(request);
    const params = new URL(request.url).searchParams;
    const id = params.get('id')?.trim() ?? '';
    const recordParam = params.get('record')?.trim().slice(0, 300) ?? '';

    const [settings, directory] = await Promise.all([readAuditSettings(), loadDirectory().catch(() => null)]);
    const present = (events: Awaited<ReturnType<typeof recordEvents>>) =>
      events.filter((event) => visibleToViewer(viewer, event)).map((event) => presentEvent(event, viewer, settings.sensitiveFields));

    let event = null;
    if (id) {
      const found = await eventById(id);
      if (!found || !visibleToViewer(viewer, found)) return json({ error: 'This activity was not found.' }, 404);
      if (found.actionType === 'DELETE' && !viewer.rights.viewDeleted) return json({ error: 'Viewing deleted records needs Deleted Records › View.' }, 403);
      event = presentEvent(found, viewer, settings.sensitiveFields);
    }

    const record = recordParam || event?.recordId || event?.recordRef || '';
    // The record's id and its reference both: older rows carry only the reference.
    let lifecycle = record ? present(await recordEvents(recordParam, event?.recordId, event?.recordRef)) : [];
    // Asked by one key, a row that holds both names the other: fetch what is filed under it.
    if (recordParam && lifecycle.length) {
      const other = new Set(lifecycle.flatMap((entry) => [entry.recordId, entry.recordRef]).filter((key): key is string => Boolean(key)));
      other.delete(recordParam);
      if (other.size) lifecycle = present(await recordEvents(recordParam, ...[...other].slice(0, 9)));
    }
    if (!viewer.rights.viewDeleted) lifecycle = lifecycle.filter((entry) => entry.actionType !== 'DELETE');
    if (!event && recordParam && !lifecycle.length) return json({ error: 'No activity was found for this record.' }, 404);

    return json({
      event,
      record: record || null,
      lifecycle,
      people: peopleFor(directory, [...(event ? [event.userId] : []), ...lifecycle.map((entry) => entry.userId)]),
      canViewSensitive: viewer.rights.viewSensitive,
    });
  } catch (error) {
    return auditError(error);
  }
}
