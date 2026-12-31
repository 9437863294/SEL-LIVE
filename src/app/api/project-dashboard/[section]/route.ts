import { NextResponse } from 'next/server';

import { AccessDeniedError, accessErrorResponse, authenticateAccessViewingAs } from '@/lib/access-control-server';
import { dashboardSection, isSection, projectChoices } from '@/lib/project-dashboard/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * `GET /api/project-dashboard/projects`: the projects this person may open.
 * `GET /api/project-dashboard/{section}?project={id}`: one section of one project's dashboard
 * (`SECTION_NAMES` in src/lib/project-dashboard/figures.ts), `roi` among them. Reads only, and honours
 * Switch User. `&days=1` adds every day of the ROI. The ROI settings have a route of their own.
 */
export async function GET(request: Request, segment: { params: Promise<{ section: string }> }) {
  try {
    const context = await authenticateAccessViewingAs(request);
    const { section } = await segment.params;
    if (section === 'projects') return NextResponse.json({ projects: await projectChoices(context) }, { headers: NO_STORE });
    if (!isSection(section)) throw new AccessDeniedError('There is no such section.', 404);
    const params = new URL(request.url).searchParams;
    const projectId = params.get('project')?.trim() ?? '';
    if (!projectId || projectId.includes('/')) throw new AccessDeniedError('Choose a project first.', 400);
    return NextResponse.json(await dashboardSection(context, section, projectId, params.get('days') === '1'), { headers: NO_STORE });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    if (status >= 500) console.error('[project-dashboard]', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
