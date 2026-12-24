/**
 * Project Management › Settings › Access.
 *
 *   GET  — everybody's Project Management rights, by entry, and those they hold from elsewhere.
 *          Needs Project Management › Access › View (or Manage), held app-wide.
 *   POST — { userId, entries, reason?, expected? }: replace one person's Project Management rights.
 *          Needs Access › Manage app-wide; refused for the caller's own access; a removal
 *          needs a reason. With `expected`, the entries the editor started from, it answers 409
 *          and saves nothing when they are no longer what is stored.
 *
 * See `src/lib/project-management-access-server.ts`.
 */

import { NextResponse } from 'next/server';
import { accessErrorResponse, authenticateAccess } from '@/lib/access-control-server';
import { loadPmAccessRegister, savePmAccess } from '@/lib/project-management-access-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    return NextResponse.json(await loadPmAccessRegister(context));
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    const result = await savePmAccess(context, {
      userId: body.userId,
      entries: body.entries,
      reason: body.reason,
      expected: body.expected,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
