import { NextResponse } from 'next/server';

import { AccessDeniedError, accessErrorResponse, authenticateAccessViewingAs } from '@/lib/access-control-server';
import { previewRoi } from '@/lib/project-dashboard/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** `GET ?project={id}&rules={JSON}`: one project by the rules it has, and by these. Saves nothing. */
export async function GET(request: Request) {
  try {
    const context = await authenticateAccessViewingAs(request);
    const params = new URL(request.url).searchParams;
    const projectId = params.get('project')?.trim() ?? '';
    if (!projectId || projectId.includes('/')) throw new AccessDeniedError('Choose a project first.', 400);
    let rules: unknown = null;
    try {
      rules = JSON.parse(params.get('rules') ?? '{}');
    } catch {
      throw new AccessDeniedError('These rules cannot be read.', 400);
    }
    return NextResponse.json(await previewRoi(context, projectId, rules), { headers: NO_STORE });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status >= 500) console.error('[project-dashboard/settings/preview]', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
