import { NextResponse } from 'next/server';

import { accessErrorResponse, authenticateAccessViewingAs } from '@/lib/access-control-server';
import { roiSettingsAnswer, saveRoiSettings } from '@/lib/project-dashboard/roi-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function failure(error: unknown): NextResponse {
  const { message, status } = accessErrorResponse(error);
  if (status >= 500) console.error('[project-dashboard/settings]', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  try {
    return NextResponse.json(await roiSettingsAnswer(await authenticateAccessViewingAs(request)), { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}

/** `PUT`: the parts of the settings one page changed; the others stay as they are. */
export async function PUT(request: Request) {
  try {
    const context = await authenticateAccessViewingAs(request);
    return NextResponse.json({ settings: await saveRoiSettings(context, request, await request.json().catch(() => null)) }, { headers: NO_STORE });
  } catch (error) {
    return failure(error);
  }
}
