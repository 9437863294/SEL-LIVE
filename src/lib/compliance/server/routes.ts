import 'server-only';

/**
 * Every /api/compliance request, in one table: method and path → service. The services check rights;
 * this only authenticates, reads the body and turns errors into answers.
 */

import { NextResponse } from 'next/server';

import { AccessDeniedError, accessErrorResponse } from '@/lib/access-control-server';
import { complianceContext, ComplianceError, type ComplianceContext } from './context';
import { readFile, removeFile, saveUpload, zipPack } from './files';
import { dashboard, packAction, packView } from './packs';
import { employeeList, personDetail, savePerson } from './people';
import { addLabour, bootstrap, deploy, orderDetail, removeDeployment, saveDeployment, saveOrder, savePrincipal, saveSettings } from './setup';

interface Call { context: ComplianceContext; id: string; query: URLSearchParams; body: () => Promise<unknown>; request: Request }
type Handler = (call: Call) => Promise<unknown>;

/** `:id` is the only parameter a path takes. A pack's id is `{poId}_{YYYY-MM}`. */
export const COMPLIANCE_ROUTES: Record<string, Handler> = {
  'GET bootstrap': ({ context }) => bootstrap(context),
  'GET dashboard': ({ context, query }) => dashboard(context, query.get('month') ?? ''),
  'POST settings': async ({ context, body }) => saveSettings(context, await body()),

  'POST principals': async ({ context, body }) => savePrincipal(context, await body()),
  'PATCH principals/:id': async ({ context, id, body }) => savePrincipal(context, await body(), id),
  'POST orders': async ({ context, body }) => saveOrder(context, await body()),
  'GET orders/:id': ({ context, id }) => orderDetail(context, id),
  'PATCH orders/:id': async ({ context, id, body }) => saveOrder(context, await body(), id),
  'POST orders/:id/deployments': async ({ context, id, body }) => deploy(context, id, await body()),
  'POST orders/:id/labour': async ({ context, id, body }) => addLabour(context, id, await body()),
  'PATCH deployments/:id': async ({ context, id, body }) => saveDeployment(context, id, await body()),
  'DELETE deployments/:id': ({ context, id }) => removeDeployment(context, id),

  'GET employees': ({ context }) => employeeList(context),
  'GET people/:id': ({ context, id, query }) => personDetail(context, id, query.get('aadhaar') === 'show'),
  'PATCH people/:id': async ({ context, id, body }) => savePerson(context, id, await body()),

  'GET packs/:id': ({ context, id }) => packView(context, id),
  'POST packs/:id': async ({ context, id, body }) => packAction(context, id, await body()),
  'POST packs/:id/files': ({ context, id, request }) => saveUpload(context, id, request),
  'GET packs/:id/zip': ({ context, id }) => zipPack(context, id),
  'GET files/:id': ({ context, id }) => readFile(context, id),
  'DELETE files/:id': ({ context, id }) => removeFile(context, id),
};

export function findRoute(method: string, segments: readonly string[]): { handler: Handler; id: string } | null {
  if (segments.length > 3) return null;
  const exact = `${method} ${segments.join('/')}`;
  if (Object.hasOwn(COMPLIANCE_ROUTES, exact)) return { handler: COMPLIANCE_ROUTES[exact], id: '' };
  const pattern = `${method} ${segments.map((segment, index) => (index === 1 ? ':id' : segment)).join('/')}`;
  if (segments.length < 2 || !/^[A-Za-z0-9_-]{1,200}$/.test(segments[1]) || !Object.hasOwn(COMPLIANCE_ROUTES, pattern)) return null;
  return { handler: COMPLIANCE_ROUTES[pattern], id: segments[1] };
}

const MAX_BODY = 2 * 1024 * 1024;
export async function serveCompliance(request: Request, segment: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await segment.params;
  const route = findRoute(request.method, path);
  if (!route) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  try {
    const context = await complianceContext(request);
    const body = async (): Promise<unknown> => {
      if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw new ComplianceError('The request is too large.', 413);
      try { return await request.json(); } catch { throw new ComplianceError('The request body is not valid JSON.'); }
    };
    const result = await route.handler({ context, id: route.id, query: new URL(request.url).searchParams, body, request });
    return result instanceof Response ? result : NextResponse.json(result ?? { ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof ComplianceError) return NextResponse.json({ error: error.message, fields: error.fields }, { status: error.status });
    if (error instanceof AccessDeniedError) return NextResponse.json({ error: error.message }, { status: error.status });
    // Named by route, never by content: these records hold wages and identity numbers.
    console.error(`[compliance ${request.method} ${path[0]}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
