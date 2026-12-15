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

/** What the refusal names, per right. */
const NEEDS: Partial<Record<keyof AuditRights, string>> = {
  any: 'one of the Application Update Status screens',
  dashboard: 'Application Update Status › Dashboard › View',
  moduleList: 'Application Update Status › Modules › View',
  users: 'Application Update Status › Users › View',
  history: 'Application Update Status › History › View',
  search: 'Application Update Status › Data Search › View',
  viewDeleted: 'Application Update Status › Deleted Records › View',
  failed: 'Application Update Status › Failed Activities › View',
  coverage: 'Application Update Status › Coverage › View',
  settingsView: 'Application Update Status › Settings › View',
  settingsEdit: 'Application Update Status › Settings › Edit',
  export: 'Application Update Status › History › Export',
};

/** Refuse unless the viewer holds `need`. */
export function requireRight(viewer: AuditViewerContext, need: keyof AuditRights): void {
  if (!viewer.rights[need]) throw new AccessDeniedError(`This needs ${NEEDS[need] ?? 'a permission you do not hold'}.`);
}

/**
 * Authenticate and resolve the viewer. Reads answer as the Switch User target; writes always as the
 * signed-in account. Every route needs `need` — by default any one of the activity screens, which is
 * what opens record and activity details.
 */
export async function auditRequest(request: Request, need: keyof AuditRights = 'any'): Promise<AuditRequest> {
  const context = request.method === 'GET' ? await authenticateAccessViewingAs(request) : await authenticateAccess(request);
  const viewer = await auditViewerFor(context);
  requireRight(viewer, need);
  return { context, viewer };
}

/** An error as the response a route returns. Unexpected errors are logged, not echoed. */
export function auditError(error: unknown) {
  const { message, status } = accessErrorResponse(error);
  if (status >= 500) console.error('[application-update-status]', error);
  return json({ error: message }, status);
}
