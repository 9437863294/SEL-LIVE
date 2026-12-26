import { NextResponse } from 'next/server';
import { accessErrorResponse, authenticateAccess, requireAccess, requireAnyAccess } from '@/lib/access-control-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import { APP_ASSISTANT_RESOURCE, sanitizeAppAssistantSettings } from '@/lib/app-guide/assistant';
import { appAssistantConfigured, readAppAssistantSettings, saveAppAssistantSettings } from '@/lib/app-guide/assistant-server';
import { DATA_SOURCES } from '@/lib/app-data/registry';
import { diffRecords } from '@/lib/audit/audit-diff';
import { moduleDisplayName } from '@/lib/module-display-names';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function failure(error: unknown): NextResponse {
  const { message, status } = accessErrorResponse(error);
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/** The modules whose records it can read, for the switches. */
const modules = [...new Set(DATA_SOURCES.map((source) => source.module))]
  .map((key) => ({ key, name: moduleDisplayName(key) }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** Settings › App Assistant. `configured` is whether the server holds a Claude API key. */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAnyAccess(context, [
      { resource: APP_ASSISTANT_RESOURCE, action: 'View' },
      { resource: APP_ASSISTANT_RESOURCE, action: 'Edit' },
    ]);
    return NextResponse.json({ settings: await readAppAssistantSettings(), configured: appAssistantConfigured(), modules }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  try {
    const context = await authenticateAccess(request);
    requireAccess(context, APP_ASSISTANT_RESOURCE, 'Edit');
    const before = await readAppAssistantSettings();
    const settings = sanitizeAppAssistantSettings(await request.json().catch(() => null));
    await saveAppAssistantSettings(settings, context.userId);
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      userEmail: context.userEmail ?? undefined,
      module: ACTIVITY_MODULES.SETTINGS,
      action: 'Update App Assistant Settings',
      source: 'api',
      recordId: 'appAssistant',
      recordRef: 'App Assistant',
      details: { changes: diffRecords({ ...before }, { ...settings }) },
      ...requestProvenance(request),
    }).catch(() => undefined);
    return NextResponse.json({ settings, configured: appAssistantConfigured(), modules }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}
