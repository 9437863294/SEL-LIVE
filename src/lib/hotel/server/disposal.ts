import 'server-only';

/** Disposal and replacement: requested, authorised, then carried out with its proceeds recorded. */

import { HotelRuleError } from '../domain';
import { ASSET_STATUS_LABEL, GONE_STATUSES, type DisposalRequest, type HotelAsset } from '../types';
import { levelsFor, notifyApprovers, onDecision, openApproval, withdrawApproval } from './approvals';
import { amount, checkedFiles, history, hotelById, hotelsFor, may, need, nextNumber, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog, type HotelMessage } from './notify';
import { assets, col, db, disposals, properties, touched } from './store';

const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });

export async function listDisposals(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'disposal.view', hotelId);
  const hotels = await properties(context.organizationId);
  return { rows: (await disposals(context.organizationId)).filter((row) => reach.has(row.hotelId)).map((row) => ({ ...row, hotel: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '' })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}

export async function createDisposal(context: HotelContext, body: Body) {
  const values = await readForm(context, 'disposal', body);
  const picked = (await assets(context.organizationId)).find((asset) => asset.id === values.assetId);
  if (!picked) throw fail('assetId', 'Choose the asset.');
  need(context, 'disposal.create', picked.hotelId);
  const hotel = await hotelById(context, picked.hotelId);
  const id = requestId(body);
  const { row, messages } = await db().runTransaction(async (tx) => {
    const ref = col('disposals').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { row: { ...existing.data(), id } as DisposalRequest, messages: [] as HotelMessage[] };
    const { ref: assetRef, row: asset } = await readRecord<HotelAsset>(tx, context, 'assets', picked.id, 'asset');
    if (GONE_STATUSES.includes(asset.status)) throw fail('assetId', `${asset.code} is already ${ASSET_STATUS_LABEL[asset.status].toLowerCase()}.`, 409);
    if (asset.activeTransferId || asset.activeDisposalId) throw fail('assetId', `${asset.code} is already on an open ${asset.activeDisposalId ? 'disposal' : 'transfer'}.`, 409);
    if (asset.openRepairIds.length) throw fail('assetId', `${asset.code} has an open repair. Close it, or mark it beyond economical repair, first.`, 409);
    const { number, take } = await nextNumber(tx, context, 'DSP', hotel.code);
    take();
    const request = { kind: 'disposal' as const, recordId: id, recordRef: number, hotelId: hotel.id, title: `${values.kind}: ${asset.code} ${asset.name} — ${values.reason}`.slice(0, 200), amount: asset.purchasePrice ?? 0, categoryId: asset.categoryId };
    // Giving an asset up always takes a second person, whatever the settings say.
    const opened = openApproval(tx, context, request, levelsFor(context, request) ?? [{ name: 'Authorisation', userIds: [], roles: [] }]);
    const next = { ...stampNew(context), ...values, id, number, status: 'requested', hotelId: hotel.id, assetId: asset.id, assetCode: asset.code, assetName: asset.name, purchaseValue: asset.purchasePrice ?? 0, repairCost: asset.repairCost, condition: asset.condition, approvalId: opened.id, previousStatus: asset.status, disposedOn: null, proceeds: null, buyer: null, paymentReference: null } as unknown as DisposalRequest;
    tx.set(ref, next);
    tx.set(assetRef, { activeDisposalId: id, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'disposal', id, ref: number, hotelId: hotel.id, action: `Requested ${String(values.kind).toLowerCase()}`, after: { asset: asset.code, method: next.method }, reason: next.reason });
    return { row: next, messages: await notifyApprovers(context, opened.approval) };
  });
  touched('disposals', 'assets', 'approvals');
  afterDeliver(context, messages);
  afterLog(context, 'Request Asset Disposal', id, row.number, { asset: row.assetCode });
  return { disposal: row };
}

onDecision('disposal', async (tx, context, approval, approved, note) => {
  const { ref, row } = await readRecord<DisposalRequest>(tx, context, 'disposals', approval.recordId, 'request');
  if (row.status !== 'requested') throw new HotelRuleError('This request is no longer waiting for approval.', 409);
  const { ref: assetRef, row: asset } = await readRecord<HotelAsset>(tx, context, 'assets', row.assetId, 'asset');
  tx.set(ref, { status: approved ? 'approved' : 'rejected', ...stampEdit(context) }, { merge: true });
  tx.set(assetRef, { ...(approved ? { status: 'awaiting_disposal' } : { activeDisposalId: null }), ...stampEdit(context) }, { merge: true });
  history(tx, context, { type: 'asset', id: asset.id, ref: asset.code, hotelId: asset.hotelId, action: `${row.kind} ${approved ? 'authorised' : 'rejected'} (${row.number})`, before: { status: asset.status }, after: { status: approved ? 'awaiting_disposal' : asset.status }, reason: note });
  touched('disposals', 'assets');
});

export async function disposalAction(context: HotelContext, id: string, body: Body) {
  const action = String(body.action ?? '');
  const files = await checkedFiles(context, body.files);
  const note = str(body, 'note');
  const row = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<DisposalRequest>(tx, context, 'disposals', id, 'request');
    const { ref: assetRef, row: asset } = await readRecord<HotelAsset>(tx, context, 'assets', current.assetId, 'asset');
    const patch: Partial<DisposalRequest> = {};
    if (action === 'complete') {
      need(context, 'disposal.approve', current.hotelId);
      if (current.status !== 'approved') throw new HotelRuleError('Only an authorised disposal can be carried out.', 409);
      const disposedOn = str(body, 'disposedOn', 10) ?? context.today;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(disposedOn) || disposedOn > context.today || disposedOn < current.createdAt.slice(0, 10)) throw fail('disposedOn', 'The disposal date must be between the request and today.');
      const proceeds = amount(body, 'proceeds', 'Proceeds') ?? 0;
      if (current.method === 'Sale' && !str(body, 'buyer')) throw fail('buyer', 'Say who bought it.');
      Object.assign(patch, { status: 'completed', disposedOn, proceeds, buyer: str(body, 'buyer'), paymentReference: str(body, 'paymentReference', 100), files: [...(current.files ?? []), ...files] });
      tx.set(assetRef, { status: 'disposed', activeDisposalId: null, disposedOn, disposalId: id, ...stampEdit(context) }, { merge: true });
      history(tx, context, { type: 'asset', id: asset.id, ref: asset.code, hotelId: asset.hotelId, action: `Disposed (${current.number})`, before: { status: asset.status }, after: { status: 'disposed', disposedOn, proceeds }, reason: current.reason });
    } else if (action === 'cancel') {
      if (current.createdById !== context.userId && !may(context, 'disposal.approve', current.hotelId)) throw new HotelRuleError('Only the person who asked, or an approver, can cancel this.', 403);
      if (!['requested', 'approved'].includes(current.status)) throw new HotelRuleError('It is already finished.', 409);
      if (!note) throw fail('note', 'Say why it is cancelled.');
      if (current.status === 'requested') withdrawApproval(tx, context, current.approvalId);
      patch.status = 'cancelled';
      tx.set(assetRef, { status: current.previousStatus ?? 'faulty', activeDisposalId: null, ...stampEdit(context) }, { merge: true });
    } else throw new HotelRuleError('Unknown action.');
    tx.set(ref, { ...patch, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'disposal', id, ref: current.number, hotelId: current.hotelId, action: action === 'complete' ? 'Disposed' : 'Cancelled', before: { status: current.status }, after: patch, reason: note });
    return { ...current, ...patch };
  });
  touched('disposals', 'assets', 'approvals');
  afterLog(context, action === 'complete' ? 'Complete Asset Disposal' : 'Cancel Asset Disposal', id, row.number, { proceeds: row.proceeds });
  return { disposal: row };
}
