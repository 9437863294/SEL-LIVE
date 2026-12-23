import 'server-only';

/**
 * Moving assets: Draft → Requested → Approved → Dispatched → In transit → Received → Completed, with
 * rejection, cancellation and differences. An asset on an open transfer is locked to it; where it is,
 * and which hotel owns it, change only when the receiving side confirms.
 */

import { FieldValue } from 'firebase-admin/firestore';

import { HotelRuleError, indexLocations, locationPath, requireStep, statusAt, TRANSFER_FLOW } from '../domain';
import { ASSET_STATUS_LABEL, CONDITIONS, GONE_STATUSES, stripUndefined, type AssetTransfer, type Condition, type HotelAsset, type HotelLocation, type TransferEnd, type TransferLine } from '../types';
import { levelsFor, notifyApprovers, onDecision, openApproval, withdrawApproval } from './approvals';
import { nextAssetCodes } from './assets';
import { checkedFiles, history, hotelById, hotelsFor, may, need, needText, nextNumber, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog, peopleWho, type HotelMessage } from './notify';
import { assets, categories, col, db, locations, properties, touched, transfers, vendors } from './store';

type Tx = FirebaseFirestore.Transaction;
const LINK = (id: string) => `/hotel-management/transfers?id=${id}`;
const conditionOf = (value: unknown, fallback: Condition): Condition => CONDITIONS.find((entry) => entry === value) ?? fallback;

export async function listTransfers(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'transfers.view', hotelId);
  const [rows, places, hotels, vendorRows] = await Promise.all([transfers(context.organizationId), locations(context.organizationId), properties(context.organizationId), vendors(context.organizationId)]);
  const index = indexLocations(places);
  const label = (end: TransferEnd) => (end.kind === 'vendor' ? (vendorRows.find((vendor) => vendor.id === end.vendorId)?.name ?? 'Vendor') : [hotels.find((hotel) => hotel.id === end.hotelId)?.name, locationPath(end.locationId, index)].filter(Boolean).join(' › '));
  return { rows: rows.filter((row) => row.hotelIds.some((id) => reach.has(id))).map((row) => ({ ...row, fromLabel: label(row.from), toLabel: label(row.to) })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}

async function readAssets(tx: Tx, context: HotelContext, ids: string[]): Promise<HotelAsset[]> {
  const snapshots = ids.length ? await tx.getAll(...ids.map((id) => col('assets').doc(id))) : [];
  return snapshots.map((snapshot) => {
    const data = snapshot.data();
    if (!data || data.organizationId !== context.organizationId) throw new HotelRuleError('One of the assets was not found.', 404);
    return { ...data, id: snapshot.id } as HotelAsset;
  });
}

export async function createTransfer(context: HotelContext, body: Body) {
  const org = context.organizationId;
  const wanted = (Array.isArray(body.lines) ? (body.lines as Body[]) : []).slice(0, 200);
  const ids = [...new Set(wanted.map((line) => String(line.assetId ?? '')).filter(Boolean))];
  if (!ids.length || ids.length !== wanted.length) throw new HotelRuleError('Choose the assets to transfer, each once.');
  const to = (body.to ?? {}) as Body;
  const places = await locations(org);
  let destination: TransferEnd;
  let place: HotelLocation | null = null;
  if (to.kind === 'vendor') {
    const vendor = (await vendors(org)).find((entry) => entry.id === to.vendorId);
    if (!vendor) throw new HotelRuleError('Choose the vendor.', 400, { fields: { to: 'Choose the vendor.' } });
    destination = { kind: 'vendor', hotelId: null, locationId: null, vendorId: vendor.id };
  } else {
    place = places.find((entry) => entry.id === to.locationId && entry.active) ?? null;
    if (!place) throw new HotelRuleError('Choose where the assets go.', 400, { fields: { to: 'Choose where the assets go.' } });
    destination = { kind: 'location', hotelId: place.hotelId, locationId: place.id, vendorId: null };
  }
  const reason = needText(body, 'reason', 'The reason');
  const photos = await checkedFiles(context, body.photos);
  const documents = await checkedFiles(context, body.documents);
  const id = requestId(body);
  const draft = body.draft === true;
  const { row, messages } = await db().runTransaction(async (tx) => {
    const ref = col('transfers').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { row: { ...existing.data(), id } as AssetTransfer, messages: [] };
    const held = await readAssets(tx, context, ids);
    const first = held[0];
    need(context, 'transfers.create', first.hotelId);
    const lines: TransferLine[] = held.map((asset, position) => {
      const quantity = asset.tracking === 'quantity' ? Number(wanted[position].quantity ?? asset.quantity) : 1;
      if (asset.hotelId !== first.hotelId || asset.atVendorId !== first.atVendorId) throw new HotelRuleError('Assets on one transfer must all be at the same hotel (or the same vendor).');
      if (GONE_STATUSES.includes(asset.status) || asset.status === 'missing') throw new HotelRuleError(`${asset.code} is ${ASSET_STATUS_LABEL[asset.status].toLowerCase()} and cannot be transferred.`, 409);
      if (asset.activeTransferId || asset.activeDisposalId) throw new HotelRuleError(`${asset.code} is already on an open ${asset.activeTransferId ? 'transfer' : 'disposal'}.`, 409);
      if (!asset.atVendorId && destination.locationId && asset.locationId === destination.locationId) throw new HotelRuleError(`${asset.code} is already there.`);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > asset.quantity) throw new HotelRuleError(`Transfer between 1 and ${asset.quantity} of ${asset.code}.`);
      if (destination.kind === 'vendor' && quantity !== asset.quantity) throw new HotelRuleError(`Send the whole of ${asset.code} to the vendor.`);
      return { assetId: asset.id, code: asset.code, name: asset.name, quantity, fromLocationId: asset.locationId, conditionBefore: conditionOf(wanted[position].condition, asset.condition), conditionAfter: null, received: null, receivedQuantity: null, note: null };
    });
    if (destination.kind === 'vendor' && first.atVendorId) throw new HotelRuleError('These assets are already with a vendor. Bring them back first.', 409);
    const hotel = await hotelById(context, first.hotelId);
    const { number, take } = await nextNumber(tx, context, 'TRF', hotel.code);
    take();
    const request = { kind: 'transfer' as const, recordId: id, recordRef: number, hotelId: hotel.id, title: `${lines.length === 1 ? `${lines[0].code} ${lines[0].name}` : `${lines.length} assets`}: ${reason}`, amount: Math.round(held.reduce((total, asset) => total + (asset.purchasePrice ?? 0), 0)), categoryId: first.categoryId };
    const levels = draft ? null : levelsFor(context, request);
    const opened = levels ? openApproval(tx, context, request, levels) : null;
    const next: AssetTransfer = {
      ...stampNew(context), id, number, status: draft ? 'draft' : opened ? 'requested' : 'approved', hotelId: hotel.id, hotelIds: [...new Set([hotel.id, destination.hotelId ?? hotel.id])],
      from: first.atVendorId ? { kind: 'vendor', hotelId: hotel.id, locationId: null, vendorId: first.atVendorId } : { kind: 'location', hotelId: hotel.id, locationId: first.locationId, vendorId: null },
      to: destination, reason, lines, photos, documents, approvalId: opened?.id ?? null, approvedByName: null, dispatchedByName: null, dispatchedAt: null, receivedByName: null, receivedAt: null, completedAt: null, discrepancyNote: null, repairId: str(body, 'repairId', 100),
    };
    tx.set(ref, next);
    if (!draft) for (const asset of held) tx.set(col('assets').doc(asset.id), { activeTransferId: id, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'transfer', id, ref: number, hotelId: hotel.id, action: draft ? 'Drafted transfer' : 'Requested transfer', after: { to: destination, lines: lines.map((line) => line.code), reason } });
    return { row: next, messages: opened ? await notifyApprovers(context, opened.approval) : [] };
  });
  touched('transfers', 'assets', 'approvals');
  afterDeliver(context, messages);
  afterLog(context, 'Request Hotel Asset Transfer', id, row.number, { assets: row.lines.length });
  return { transfer: row };
}

onDecision('transfer', async (tx, context, approval, approved, note) => {
  const { ref, row } = await readRecord<AssetTransfer>(tx, context, 'transfers', approval.recordId, 'transfer');
  if (row.status !== 'requested') throw new HotelRuleError('This transfer is no longer waiting for approval.', 409);
  tx.set(ref, { status: approved ? 'approved' : 'rejected', approvedByName: approved ? context.userName : null, ...stampEdit(context) }, { merge: true });
  if (!approved) for (const line of row.lines) tx.set(col('assets').doc(line.assetId), { activeTransferId: null, ...stampEdit(context) }, { merge: true });
  touched('transfers', 'assets');
  history(tx, context, { type: 'transfer', id: row.id, ref: row.number, hotelId: row.hotelId, action: approved ? 'Transfer approved' : 'Transfer rejected', reason: note });
  return approved ? [{ userIds: await peopleWho(context, 'transfers.dispatch', row.hotelId), title: `${row.number} is ready to dispatch`, body: `${row.lines.length} asset(s): ${row.reason}`, link: LINK(row.id), hotelId: row.hotelId }] : [];
});

/** Puts the assets where they now are. `row` is the transfer with its receipt recorded. */
async function finalise(tx: Tx, context: HotelContext, row: AssetTransfer, held: HotelAsset[], hotels: Awaited<ReturnType<typeof properties>>, places: HotelLocation[]): Promise<() => void> {
  const place = row.to.locationId ? places.find((entry) => entry.id === row.to.locationId) : null;
  const cats = await categories(context.organizationId);
  const splits: { line: TransferLine; asset: HotelAsset; moved: number; code: string; take: (ids: string[]) => void; id: string }[] = [];
  // Part of a quantity moved: what arrived becomes a record of its own at the destination.
  for (const [position, line] of row.lines.entries()) {
    const moved = line.received ? (line.receivedQuantity ?? line.quantity) : 0;
    const asset = held[position];
    if (moved > 0 && moved < asset.quantity) {
      const hotel = hotels.find((entry) => entry.id === row.to.hotelId);
      const category = cats.find((entry) => entry.id === asset.categoryId);
      if (!hotel || !category) throw new HotelRuleError('The destination hotel was not found.', 409);
      if (splits.length) throw new HotelRuleError('Send part-quantities on separate transfers.', 409);
      const { codes, take } = await nextAssetCodes(tx, context, hotel, category, 1);
      splits.push({ line, asset, moved, code: codes[0], take, id: `${row.id}_split_${position}` });
    }
  }
  return () => {
    row.lines.forEach((line, position) => {
      const asset = held[position];
      const ref = col('assets').doc(asset.id);
      const release = { activeTransferId: null, ...stampEdit(context) };
      const moved = line.received ? (line.receivedQuantity ?? line.quantity) : 0;
      const condition = line.conditionAfter ?? asset.condition;
      const damaged = condition === 'Damaged' || condition === 'Unusable';
      let patch: Partial<HotelAsset>;
      const split = splits.find((entry) => entry.asset.id === asset.id);
      if (row.to.kind === 'vendor') patch = line.received ? { atVendorId: row.to.vendorId, condition, status: 'under_repair' } : { status: beforeDispatch(asset, line, places) };
      else if (!line.received || moved === 0) patch = { status: 'missing' };
      else if (split) {
        const share = split.moved / asset.quantity;
        const price = asset.purchasePrice === null ? null : Math.round(asset.purchasePrice * share * 100) / 100;
        const lost = line.quantity - split.moved;
        const copy: HotelAsset = { ...asset, ...stampNew(context), id: split.id, code: split.code, hotelId: row.to.hotelId as string, locationId: row.to.locationId, quantity: split.moved, purchasePrice: price, condition, status: statusAt(place, { condition }, 'working'), activeTransferId: null, repairCount: 0, repairCost: 0, downtimeMinutes: 0, openRepairIds: [], splitFrom: asset.id };
        split.take([split.id]);
        tx.set(col('assets').doc(split.id), stripUndefined(copy));
        history(tx, context, { type: 'asset', id: split.id, ref: split.code, hotelId: copy.hotelId, action: `Received ${split.moved} from ${asset.code} on ${row.number}`, after: { code: split.code, quantity: split.moved } });
        const left = asset.quantity - split.moved - lost;
        const lostPrice = price === null || !left || !lost ? 0 : Math.round(((asset.purchasePrice ?? 0) * lost * 100) / asset.quantity) / 100;
        if (lost > 0 && left > 0) {
          const lostId = `${row.id}_lost_${position}`;
          tx.set(col('assets').doc(lostId), stripUndefined({ ...asset, ...stampNew(context), id: lostId, code: `${asset.code}-${row.number}`, quantity: lost, purchasePrice: price === null ? null : lostPrice, status: 'missing', activeTransferId: null, repairCount: 0, repairCost: 0, downtimeMinutes: 0, openRepairIds: [], splitFrom: asset.id }));
          history(tx, context, { type: 'asset', id: lostId, ref: `${asset.code}-${row.number}`, hotelId: asset.hotelId, action: `${lost} of ${asset.code} did not arrive on ${row.number}`, after: { quantity: lost, status: 'missing' }, reason: row.discrepancyNote });
        }
        patch = { quantity: Math.max(left, 0) || asset.quantity - split.moved, purchasePrice: price === null ? null : Math.round(((asset.purchasePrice ?? 0) - price - lostPrice) * 100) / 100, status: left > 0 ? beforeDispatch(asset, line, places) : 'missing' };
      } else patch = { hotelId: row.to.hotelId as string, locationId: row.to.locationId, exactLocation: null, atVendorId: null, condition, status: asset.openRepairIds.length ? (damaged ? 'faulty' : 'under_repair') : statusAt(place, { condition }, 'working') };
      tx.set(ref, { ...patch, ...release }, { merge: true });
      history(tx, context, { type: 'asset', id: asset.id, ref: asset.code, hotelId: (patch.hotelId as string) ?? asset.hotelId, action: line.received ? `Transferred on ${row.number}` : `Not received on ${row.number}`, before: asset, after: patch, reason: row.reason });
      // The new hotel's people must be able to open the asset's photos and papers.
      if (patch.hotelId && patch.hotelId !== asset.hotelId) for (const file of [...asset.photos, ...asset.documents, ...asset.invoiceFiles]) tx.set(col('uploads').doc(file.id), { hotelIds: FieldValue.arrayUnion(patch.hotelId), updatedAt: context.now }, { merge: true });
    });
  };
}
const beforeDispatch = (asset: HotelAsset, line: TransferLine, places: HotelLocation[]) => statusAt(places.find((entry) => entry.id === line.fromLocationId), { condition: asset.condition }, asset.openRepairIds.length ? 'faulty' : 'working');

export async function transferAction(context: HotelContext, transferId: string, body: Body) {
  const action = String(body.action ?? '');
  const org = context.organizationId;
  const [hotels, places] = await Promise.all([properties(org), locations(org)]);
  const photos = await checkedFiles(context, body.photos);
  const documents = await checkedFiles(context, body.documents);
  const note = str(body, 'note');
  const { row, messages } = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<AssetTransfer>(tx, context, 'transfers', transferId, 'transfer');
    if (!current.hotelIds.some((id) => may(context, 'transfers.view', id))) throw new HotelRuleError('That transfer was not found.', 404);
    requireStep(TRANSFER_FLOW, action, current.status);
    const patch: Partial<AssetTransfer> = { ...(photos.length ? { photos: [...current.photos, ...photos] } : {}), ...(documents.length ? { documents: [...current.documents, ...documents] } : {}) };
    const held = await readAssets(tx, context, current.lines.map((line) => line.assetId));
    let messages: HotelMessage[] = [];
    let write: () => void = () => undefined;
    const receiver = current.to.hotelId ?? current.hotelId;
    const eachAsset = (change: (asset: HotelAsset, line: TransferLine) => Partial<HotelAsset>) => () => held.forEach((asset, position) => tx.set(col('assets').doc(asset.id), { ...change(asset, current.lines[position]), ...stampEdit(context) }, { merge: true }));

    if (action === 'submit') {
      need(context, 'transfers.create', current.hotelId);
      const busy = held.find((asset) => asset.activeTransferId || asset.activeDisposalId || GONE_STATUSES.includes(asset.status) || asset.status === 'missing');
      if (busy) throw new HotelRuleError(`${busy.code} is no longer free to transfer.`, 409);
      const moved = held.find((asset, position) => asset.locationId !== current.lines[position].fromLocationId || asset.hotelId !== current.hotelId);
      if (moved) throw new HotelRuleError(`${moved.code} has moved since this was drafted. Raise a new transfer.`, 409);
      const request = { kind: 'transfer' as const, recordId: transferId, recordRef: current.number, hotelId: current.hotelId, title: `${current.lines.length} asset(s): ${current.reason}`, amount: Math.round(held.reduce((total, asset) => total + (asset.purchasePrice ?? 0), 0)), categoryId: held[0].categoryId };
      const levels = levelsFor(context, request);
      const opened = levels ? openApproval(tx, context, request, levels) : null;
      Object.assign(patch, { status: opened ? 'requested' : 'approved', approvalId: opened?.id ?? null });
      if (opened) messages = await notifyApprovers(context, opened.approval);
      write = eachAsset(() => ({ activeTransferId: transferId }));
    } else if (action === 'cancel') {
      if (current.createdById !== context.userId) need(context, 'transfers.approve', current.hotelId);
      if (!note) throw new HotelRuleError('Say why it is cancelled.', 400, { fields: { note: 'Say why it is cancelled.' } });
      patch.status = 'cancelled';
      if (current.status === 'requested') withdrawApproval(tx, context, current.approvalId);
      write = () => held.forEach((asset) => { if (asset.activeTransferId === transferId) tx.set(col('assets').doc(asset.id), { activeTransferId: null, ...stampEdit(context) }, { merge: true }); });
    } else if (action === 'dispatch') {
      need(context, 'transfers.dispatch', current.hotelId);
      Object.assign(patch, { status: 'dispatched', dispatchedByName: context.userName, dispatchedAt: context.now });
      write = eachAsset((asset, line) => (line.quantity < asset.quantity ? {} : { status: 'in_transit' }));
      messages = [{ userIds: await peopleWho(context, 'transfers.receive', receiver), title: `${current.number} is on its way`, body: `${current.lines.length} asset(s): ${current.reason}`, link: LINK(transferId), hotelId: receiver }];
    } else if (action === 'transit') {
      need(context, 'transfers.dispatch', current.hotelId);
      patch.status = 'in_transit';
    } else if (action === 'receive') {
      need(context, 'transfers.receive', receiver);
      const answers = new Map((Array.isArray(body.lines) ? (body.lines as Body[]) : []).map((line) => [String(line.assetId), line]));
      const lines = current.lines.map((line): TransferLine => {
        const answer = answers.get(line.assetId) ?? {};
        const received = answer.received !== false;
        const quantity = received ? Number(answer.quantity ?? line.quantity) : 0;
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > line.quantity) throw new HotelRuleError(`Between 0 and ${line.quantity} of ${line.code} can be received.`);
        return { ...line, received: received && quantity > 0, receivedQuantity: quantity, conditionAfter: received ? conditionOf(answer.condition, line.conditionBefore) : null, note: str(answer, 'note') };
      });
      const different = lines.some((line) => !line.received || line.receivedQuantity !== line.quantity || (line.conditionAfter !== line.conditionBefore && ['Damaged', 'Unusable'].includes(line.conditionAfter ?? '')));
      Object.assign(patch, { lines, receivedByName: context.userName, receivedAt: context.now, discrepancyNote: different ? note : null });
      if (different) {
        if (!note) throw new HotelRuleError('Describe what did not arrive as sent.', 400, { fields: { note: 'Describe what did not arrive as sent.' } });
        patch.status = 'discrepancy';
        messages = [{ userIds: [current.createdById, ...(await peopleWho(context, 'transfers.approve', current.hotelId))], title: `${current.number} arrived with a difference`, body: note, link: LINK(transferId), severity: 'WARNING', hotelId: current.hotelId }];
      } else if (context.settings.autoCompleteTransfers) {
        write = await finalise(tx, context, { ...current, ...patch } as AssetTransfer, held, hotels, places);
        Object.assign(patch, { status: 'completed', completedAt: context.now });
      } else patch.status = 'received';
    } else {
      // complete, resolve: the receiving side (or an approver, for a difference) settles it.
      if (action === 'complete') need(context, 'transfers.receive', receiver);
      else {
        need(context, 'transfers.approve', current.hotelId);
        if (!note) throw new HotelRuleError('Say how the difference was settled.', 400, { fields: { note: 'Say how the difference was settled.' } });
        patch.discrepancyNote = [current.discrepancyNote, `Settled by ${context.userName}: ${note}`].filter(Boolean).join('\n');
      }
      write = await finalise(tx, context, current, held, hotels, places);
      Object.assign(patch, { status: 'completed', completedAt: context.now });
    }
    tx.set(ref, { ...patch, ...stampEdit(context) }, { merge: true });
    write();
    history(tx, context, { type: 'transfer', id: transferId, ref: current.number, hotelId: current.hotelId, action: TRANSFER_FLOW[action as keyof typeof TRANSFER_FLOW].label, before: { status: current.status }, after: { status: patch.status }, reason: note });
    if (patch.status === 'completed') messages.push({ userIds: [current.createdById], title: `${current.number} is complete`, body: `Received by ${patch.receivedByName ?? current.receivedByName ?? context.userName}.`, link: LINK(transferId), hotelId: current.hotelId });
    return { row: { ...current, ...patch }, messages };
  });
  touched('transfers', 'assets', 'approvals');
  afterDeliver(context, messages);
  afterLog(context, `Transfer: ${TRANSFER_FLOW[action as keyof typeof TRANSFER_FLOW].label}`, transferId, row.number, { status: row.status });
  return { transfer: row };
}

/** For the picker: assets free to transfer from a hotel. */
export async function transferable(context: HotelContext, hotelId: string) {
  need(context, 'transfers.create', hotelId);
  return { rows: (await assets(context.organizationId)).filter((asset) => asset.hotelId === hotelId && !asset.activeTransferId && !asset.activeDisposalId && !GONE_STATUSES.includes(asset.status) && asset.status !== 'missing').map(({ id, code, name, quantity, tracking, condition, locationId, atVendorId }) => ({ id, code, name, quantity, tracking, condition, locationId, atVendorId })) };
}
