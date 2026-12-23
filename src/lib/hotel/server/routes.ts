import 'server-only';

/**
 * Every /api/hotel request, in one table: method and path → service. The services check rights; this
 * only authenticates, reads the body and turns errors into answers.
 */

import { NextResponse } from 'next/server';

import { AccessDeniedError, accessErrorResponse } from '@/lib/access-control-server';
import { decide, listApprovals } from './approvals';
import { assetAction, assetDetail, createAsset, createAssets, editAsset, historyFor, importAssets, itemLedger, listAssets } from './assets';
import { contractAction, listContracts, listWarranties, saveClaim, saveContract } from './contracts';
import { hotelContext, HotelError, str, type Body, type HotelContext } from './context';
import { createDisposal, disposalAction, listDisposals } from './disposal';
import { listMaintenance, saveSchedule, workOrderAction } from './maintenance';
import { addQuotation, addRooms, bootstrap, listRooms, listVendors, roomDetail, saveBudget, saveCategory, saveLocation, saveProperty, saveRoomType, saveSettings, saveTeam, saveVendor, setRoomBlock } from './masters';
import { dashboard, notificationLog, removeView, runReport, savedViews, saveView, search } from './overview';
import { createRepair, listRepairs, repairAction, repairDetail } from './repairs';
import { createStockDocument, ledger, listStockDocuments, saveItem, stockAction, stockSummary } from './stock';
import { createTransfer, listTransfers, transferable, transferAction } from './transfers';
import { readUpload, saveUpload } from './uploads';
import { listVerifications, startVerification, verificationAction, verificationDetail } from './verification';
import { need } from './context';

interface Call { context: HotelContext; id: string; query: URLSearchParams; body: () => Promise<Body>; request: Request }
type Handler = (call: Call) => Promise<unknown>;
const hotel = (call: Call) => call.query.get('hotelId');

/** `:id` is the only parameter a path takes. */
export const HOTEL_ROUTES: Record<string, Handler> = {
  'GET bootstrap': ({ context }) => bootstrap(context),
  'GET dashboard': (call) => dashboard(call.context, hotel(call)),
  'GET search': ({ context, query }) => search(context, query.get('q') ?? ''),
  'GET views': ({ context }) => savedViews(context),
  'POST views': async ({ context, body }) => saveView(context, await body()),
  'DELETE views/:id': ({ context, id }) => removeView(context, id),
  'GET history/:id': ({ context, id }) => historyFor(context, id),

  'POST properties': async ({ context, body }) => saveProperty(context, await body()),
  'PATCH properties/:id': async ({ context, id, body }) => saveProperty(context, await body(), id),
  'POST properties/:id/team': async ({ context, id, body }) => saveTeam(context, id, await body()),
  'POST properties/:id/budget': async ({ context, id, body }) => saveBudget(context, id, await body()),
  'POST locations': async ({ context, body }) => saveLocation(context, await body()),
  'PATCH locations/:id': async ({ context, id, body }) => saveLocation(context, await body(), id),
  'GET rooms': (call) => listRooms(call.context, hotel(call)),
  'POST rooms': async ({ context, body }) => addRooms(context, await body()),
  'GET rooms/:id': ({ context, id }) => roomDetail(context, id),
  'POST rooms/:id/block': async ({ context, id, body }) => setRoomBlock(context, id, await body()),
  'POST room-types': async ({ context, body }) => saveRoomType(context, await body()),
  'PATCH room-types/:id': async ({ context, id, body }) => saveRoomType(context, await body(), id),
  'POST categories': async ({ context, body }) => saveCategory(context, await body()),
  'PATCH categories/:id': async ({ context, id, body }) => saveCategory(context, await body(), id),
  'POST settings': async ({ context, body }) => saveSettings(context, await body()),
  'GET notifications': ({ context }) => { need(context, 'settings.view'); return notificationLog(context); },

  'GET assets': (call) => listAssets(call.context, hotel(call)),
  'POST assets': async ({ context, body }) => createAsset(context, await body()),
  'POST assets/several': async ({ context, body }) => createAssets(context, await body()),
  'POST assets/import': async ({ context, body }) => importAssets(context, await body()),
  'GET assets/:id': ({ context, id }) => assetDetail(context, id),
  'PATCH assets/:id': async ({ context, id, body }) => editAsset(context, id, await body()),
  'POST assets/:id': async ({ context, id, body }) => assetAction(context, id, await body()),

  'GET stock': (call) => stockSummary(call.context, hotel(call)),
  'POST items': async ({ context, body }) => saveItem(context, await body()),
  'PATCH items/:id': async ({ context, id, body }) => saveItem(context, await body(), id),
  'GET items/:id/ledger': (call) => itemLedger(call.context, call.id, hotel(call)),
  'GET stock/ledger': ({ context, query }) => ledger(context, query),
  'GET stock/documents': (call) => listStockDocuments(call.context, (call.query.get('types') ?? '').split(',').filter(Boolean), hotel(call)),
  'POST stock/documents': async ({ context, body }) => createStockDocument(context, await body()),
  'POST stock/documents/:id': async ({ context, id, body }) => stockAction(context, id, await body()),

  'GET transfers': (call) => listTransfers(call.context, hotel(call)),
  'GET transfers/available': (call) => transferable(call.context, hotel(call) ?? ''),
  'POST transfers': async ({ context, body }) => createTransfer(context, await body()),
  'POST transfers/:id': async ({ context, id, body }) => transferAction(context, id, await body()),

  'GET repairs': (call) => listRepairs(call.context, hotel(call)),
  'POST repairs': async ({ context, body }) => createRepair(context, await body()),
  'GET repairs/:id': ({ context, id }) => repairDetail(context, id),
  'POST repairs/:id': async ({ context, id, body }) => repairAction(context, id, await body()),

  'GET maintenance': (call) => listMaintenance(call.context, hotel(call)),
  'POST schedules': async ({ context, body }) => saveSchedule(context, await body()),
  'PATCH schedules/:id': async ({ context, id, body }) => saveSchedule(context, await body(), id),
  'POST work-orders/:id': async ({ context, id, body }) => workOrderAction(context, id, await body()),

  'GET contracts': (call) => listContracts(call.context, hotel(call)),
  'POST contracts': async ({ context, body }) => saveContract(context, await body()),
  'PATCH contracts/:id': async ({ context, id, body }) => saveContract(context, await body(), id),
  'POST contracts/:id': async ({ context, id, body }) => contractAction(context, id, await body()),
  'GET warranties': (call) => listWarranties(call.context, hotel(call)),
  'POST claims': async ({ context, body }) => saveClaim(context, await body()),
  'PATCH claims/:id': async ({ context, id, body }) => saveClaim(context, await body(), id),
  'GET vendors': ({ context }) => listVendors(context),
  'POST vendors': async ({ context, body }) => saveVendor(context, await body()),
  'PATCH vendors/:id': async ({ context, id, body }) => saveVendor(context, await body(), id),
  'POST vendors/:id/quotations': async ({ context, id, body }) => addQuotation(context, id, await body()),

  'GET verifications': (call) => listVerifications(call.context, hotel(call)),
  'POST verifications': async ({ context, body }) => startVerification(context, await body()),
  'GET verifications/:id': ({ context, id }) => verificationDetail(context, id),
  'POST verifications/:id': async ({ context, id, body }) => verificationAction(context, id, await body()),
  'GET disposals': (call) => listDisposals(call.context, hotel(call)),
  'POST disposals': async ({ context, body }) => createDisposal(context, await body()),
  'POST disposals/:id': async ({ context, id, body }) => disposalAction(context, id, await body()),
  'GET approvals': (call) => listApprovals(call.context, call.query.get('view') ?? 'waiting', hotel(call)),
  'POST approvals/:id': async ({ context, id, body }) => { const input = await body(); return decide(context, id, input.approve === true, str(input, 'note')); },

  'GET reports/:id': ({ context, id, query }) => runReport(context, id, query),
  'POST uploads': ({ context, request }) => saveUpload(context, request),
  'GET uploads/:id': ({ context, id }) => readUpload(context, id),
};

/** An exact path wins over one with an id: `assets/import` is not an asset. */
export function findRoute(method: string, segments: readonly string[]): { handler: Handler; id: string } | null {
  if (segments.length > 3) return null;
  const exact = `${method} ${segments.join('/')}`;
  if (Object.hasOwn(HOTEL_ROUTES, exact)) return { handler: HOTEL_ROUTES[exact], id: '' };
  for (let at = 1; at < segments.length; at += 1) {
    const pattern = `${method} ${segments.map((segment, index) => (index === at ? ':id' : segment)).join('/')}`;
    if (Object.hasOwn(HOTEL_ROUTES, pattern)) return { handler: HOTEL_ROUTES[pattern], id: segments[at] };
  }
  return null;
}

const MAX_BODY = 5 * 1024 * 1024;
export async function serveHotel(request: Request, segment: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await segment.params;
  const route = findRoute(request.method, path);
  if (!route) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  try {
    const context = await hotelContext(request);
    const body = async (): Promise<Body> => {
      if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw new HotelError('The request is too large.', 413);
      let value: unknown;
      try { value = await request.json(); } catch { throw new HotelError('The request body is not valid JSON.'); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HotelError('The request body is not valid.');
      return value as Body;
    };
    const result = await route.handler({ context, id: route.id, query: new URL(request.url).searchParams, body, request });
    return result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
  } catch (error) {
    if (error instanceof HotelError) return NextResponse.json({ error: error.message, details: error.details }, { status: error.status });
    if (error instanceof AccessDeniedError) return NextResponse.json({ error: error.message }, { status: error.status });
    // Named by route, never by id or content: the log is read by more people than the record.
    console.error(`[hotel ${request.method} ${path[0]}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
