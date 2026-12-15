import { ACTION_TYPE_META } from '@/lib/audit/audit-actions';
import { formatAuditValueText } from '@/lib/audit/audit-format';
import { decodeAuditCursor, parseAuditFilters } from '@/lib/audit/audit-query';
import { pageLabel } from '@/lib/audit/audit-route';
import { formatIstDateTime } from '@/lib/audit/audit-time';
import type { AuditEvent } from '@/lib/audit/audit-types';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { auditError, auditRequest, json, NO_STORE } from '@/lib/audit/server/audit-api';
import { queryEvents, readAuditSettings } from '@/lib/audit/server/audit-store';
import { auditModuleFor } from '@/lib/audit/audit-registry';
import { auditModules, departmentMembers, loadDirectory, presentEvent } from '@/lib/audit/server/audit-viewer';

export const runtime = 'nodejs';

/** The most rows one export holds. A longer period is exported in parts. */
const EXPORT_CAP = 10_000;

const HEADERS = [
  'Date & time (IST)', 'Employee ID', 'Employee name', 'Designation', 'Department', 'Module', 'Page', 'Page route',
  'Action', 'Action type', 'Record ID', 'Record reference', 'Changed fields', 'Changes', 'Reason', 'Status', 'Error',
  'Source', 'Event ID',
];

/**
 * The history, as a file: the same filters as the list, every matching row up to EXPORT_CAP, with
 * each change written out ("Amount: 15,000 → 18,500"). Needs Activity › Export (or Settings ›
 * Audit Logs › View); sensitive fields stay masked without View Sensitive.
 *
 *   GET /api/application-update-status/export?format=xlsx|csv&<the list's filters>
 */
export async function GET(request: Request) {
  try {
    const { context, viewer } = await auditRequest(request, 'export');
    const params = new URL(request.url).searchParams;
    const filters = parseAuditFilters(params);
    if ((filters.actionType === 'DELETE' || filters.actionTypes?.includes('DELETE')) && !viewer.rights.viewDeleted) {
      return json({ error: 'Exporting deleted records needs Deleted Records › View.' }, 403);
    }
    const format = params.get('format') === 'csv' ? 'csv' : 'xlsx';

    const [settings, directory] = await Promise.all([readAuditSettings(), loadDirectory().catch(() => null)]);
    const departmentUsers = filters.department && directory ? departmentMembers(directory, filters.department) : null;

    const events: AuditEvent[] = [];
    let cursor = decodeAuditCursor(null);
    let truncated = false;
    for (;;) {
      const page = await queryEvents(filters, viewer, { pageSize: 200, cursor, departmentUserIds: departmentUsers });
      events.push(...page.rows.map((event) => presentEvent(event, viewer, settings.sensitiveFields)));
      if (!page.nextCursor) break;
      if (events.length >= EXPORT_CAP) {
        truncated = true;
        break;
      }
      cursor = decodeAuditCursor(page.nextCursor);
    }
    const kept = viewer.rights.viewDeleted ? events : events.filter((event) => event.actionType !== 'DELETE');

    const modules = auditModules();
    const rows = kept.slice(0, EXPORT_CAP).map((event) => {
      const person = directory?.people.get(event.userId);
      const route = auditModuleFor(event.module, modules).route;
      return [
        formatIstDateTime(event.at, true),
        person?.employeeId ?? event.employeeId ?? '',
        person?.name ?? event.userName ?? event.userEmail ?? event.userId,
        person?.designation ?? '',
        person?.department ?? '',
        event.module,
        event.pageRoute === null ? 'Page not recorded' : pageLabel(event.pageRoute, route),
        event.pageRoute ?? '',
        event.action,
        ACTION_TYPE_META[event.actionType].label,
        event.recordId ?? '',
        event.recordRef ?? '',
        event.changedFields.join(', '),
        Object.entries(event.changes)
          .map(([field, change]) => `${field}: ${formatAuditValueText(change.from)} → ${formatAuditValueText(change.to)}`)
          .join('; '),
        event.changeReason ?? '',
        event.status === 'failed' ? 'Failed' : 'Success',
        event.errorMessage ?? '',
        event.source,
        event.eventId,
      ];
    });

    // Downloading the trail is itself an activity on it.
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: 'Settings',
      action: 'Export Application Activity',
      actionType: 'EXPORT',
      details: {
        area: 'Application Update Status',
        format,
        rows: rows.length,
        truncated,
        periodFrom: filters.from,
        periodTo: filters.to,
        module: filters.module ?? null,
        userFilter: filters.userId ?? null,
        types: filters.actionTypes ?? (filters.actionType ? [filters.actionType] : null),
      },
      source: 'api',
      ...requestProvenance(request),
    });

    const stamp = `${filters.from}_to_${filters.to}`;
    const headers: Record<string, string> = { ...NO_STORE, 'X-Export-Rows': String(rows.length), 'X-Export-Truncated': String(truncated) };

    if (format === 'csv') {
      const cell = (value: unknown) => {
        const text = String(value ?? '');
        // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
        const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
        return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const csv = [HEADERS, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
      return new Response(`﻿${csv}`, {
        headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="application-activity_${stamp}.csv"` },
      });
    }

    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Activity');
    sheet.addRow(HEADERS);
    rows.forEach((row) => sheet.addRow(row));
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    const widths = [22, 12, 24, 20, 18, 22, 26, 30, 28, 14, 24, 20, 28, 60, 30, 10, 30, 10, 38];
    widths.forEach((width, index) => {
      sheet.getColumn(index + 1).width = width;
    });
    if (truncated) {
      const note = workbook.addWorksheet('Note');
      note.addRow([`Only the newest ${EXPORT_CAP.toLocaleString('en-IN')} rows are included. Export a shorter period for the rest.`]);
    }
    const buffer = await workbook.xlsx.writeBuffer();
    return new Response(buffer as ArrayBuffer, {
      headers: {
        ...headers,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="application-activity_${stamp}.xlsx"`,
      },
    });
  } catch (error) {
    return auditError(error);
  }
}
