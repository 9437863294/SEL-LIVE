import { DEFAULT_SENSITIVE_FIELDS } from '@/lib/audit/audit-redact';
import { clampPeriod } from '@/lib/audit/audit-time';
import { auditError, auditRequest, json } from '@/lib/audit/server/audit-api';
import { forgetDaySummaries, readAuditSettings, saveAuditSettings } from '@/lib/audit/server/audit-store';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';

export const runtime = 'nodejs';

/**
 * Application Update Status › Settings.
 *
 *   GET                         the settings (Settings › View)
 *   PUT  { sensitiveFields }    save them (Settings › Edit)
 *   POST { action: 'recount', from, to }   drop the stored counts of those days, so the next load
 *                               counts them again from the trail (Settings › Edit)
 */
export async function GET(request: Request) {
  try {
    await auditRequest(request, 'settingsView');
    const settings = await readAuditSettings();
    return json({ settings, defaults: { sensitiveFields: DEFAULT_SENSITIVE_FIELDS } });
  } catch (error) {
    return auditError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const { context } = await auditRequest(request, 'settingsEdit');
    const body = (await request.json().catch(() => null)) as { sensitiveFields?: unknown } | null;
    if (!body || !('sensitiveFields' in body)) return json({ error: 'Nothing to save.' }, 400);
    const before = await readAuditSettings();
    const settings = await saveAuditSettings({ sensitiveFields: body.sensitiveFields }, { userId: context.userId, userName: context.userName });
    const added = settings.sensitiveFields.filter((name) => !before.sensitiveFields.includes(name));
    const removed = before.sensitiveFields.filter((name) => !settings.sensitiveFields.includes(name));
    if (added.length || removed.length) {
      await logServerActivity({
        userId: context.userId,
        userName: context.userName,
        userEmail: context.userEmail ?? undefined,
        module: 'Settings',
        action: 'Update Audit Sensitive Fields',
        details: { area: 'Application Update Status', added, removed, changes: { sensitiveFields: { from: before.sensitiveFields, to: settings.sensitiveFields } } },
        source: 'api',
        ...requestProvenance(request),
      });
    }
    return json({ settings });
  } catch (error) {
    return auditError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { context } = await auditRequest(request, 'settingsEdit');
    const body = (await request.json().catch(() => null)) as { action?: string; from?: string; to?: string } | null;
    if (body?.action !== 'recount') return json({ error: 'Unknown action.' }, 400);
    const period = clampPeriod(body.from, body.to);
    const days = await forgetDaySummaries(period);
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: 'Settings',
      action: 'Recount Application Activity',
      actionType: 'SYSTEM',
      details: { area: 'Application Update Status', periodFrom: period.from, periodTo: period.to, days },
      source: 'api',
      ...requestProvenance(request),
    });
    return json({ ok: true, period, days });
  } catch (error) {
    return auditError(error);
  }
}
