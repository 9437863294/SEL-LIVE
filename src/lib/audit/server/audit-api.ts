import 'server-only';

/**
 * The common start of every /api/application-update-status route: verify the caller (honouring
 * Switch User for reads), resolve what they may see, and refuse anybody with no reach at all.
 */

import { NextResponse } from 'next/server';

import {
  AccessDeniedError,
  accessErrorResponse,
  authenticateAccess,
  authenticateAccessViewingAs,
  type AccessRequestContext,
} from '@/lib/access-control-server';

import type { AuditRights } from '../audit-permissions';
import { auditViewerFor, type AuditViewerContext } from './audit-viewer';

export const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export interface AuditRequest {
  context: AccessRequestContext;
  viewer: AuditViewerContext;
}

/**
 * Authenticate and resolve the viewer. Reads answer as the Switch User target; writes always as the
 * signed-in account. `need` names a right beyond "any reach" the route requires.
 */
export async function auditRequest(request: Request, need?: keyof AuditRights): Promise<AuditRequest> {
  const context = request.method === 'GET' ? await authenticateAccessViewingAs(request) : await authenticateAccess(request);
  const viewer = await auditViewerFor(context);
  if (!viewer.rights.any && need !== 'settingsView' && need !== 'settingsEdit' && need !== 'coverage') {
    throw new AccessDeniedError('You do not have access to Application Update Status.');
  }
  if (need && !viewer.rights[need]) throw new AccessDeniedError('You do not have permission for this part of Application Update Status.');
  return { context, viewer };
}

/** An error as the response a route returns. Unexpected errors are logged, not echoed. */
export function auditError(error: unknown) {
  const { message, status } = accessErrorResponse(error);
  if (status >= 500) console.error('[application-update-status]', error);
  return json({ error: message }, status);
}
