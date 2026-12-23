import 'server-only';

/**
 * Physical verification of a room, floor, department, store or whole hotel. The session lists what
 * should be there when it starts; people mark what they find; differences change the registers only
 * once approved.
 */

import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { HotelRuleError, indexLocations, isWithin, locationPath, statusAt } from '../domain';
import { GONE_STATUSES, round2, round3, VERIFY_RESULTS, type HotelAsset, type StockBalance, type StockLine, type StockDocument, type VerificationSession, type VerifyLine, type VerifyResult } from '../types';
import { levelsFor, notifyApprovers, onDecision, openApproval, withdrawApproval } from './approvals';
import { checkedFiles, history, hotelById, may, need, needText, nextNumber, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog, type HotelMessage } from './notify';
import { postMovements } from './stock';
import { assets, balances, col, db, locations, properties, stockItems, touched, verifications } from './store';

/** One session is one document, and Firestore caps a document at 1 MB. */
const MAX_LINES = 2000;
const BATCH = 100;

export async function listVerifications(context: HotelContext, hotelId?: string | null) {
  const reach = new Set(Object.keys(context.rights.byHotel).filter((id) => may(context, 'verification.view', id)));
  if (hotelId && !context.rights.byHotel[hotelId]) throw new HotelRuleError('You do not have access to that hotel.', 403);
  const hotels = await properties(context.organizationId);
  return {
    rows: (await verifications(context.organizationId)).filter((row) => (!hotelId || row.hotelId === hotelId) && (reach.has(row.hotelId) || row.assignedToId === context.userId)).map(({ lines, unregistered, ...row }) => ({ ...row, hotel: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '', total: lines.length, checked: lines.filter((line) => line.result).length, differences: lines.filter((line) => line.result && !['found', 'under_repair'].includes(line.result)).length + unregistered.length })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

const canWork = (context: HotelContext, row: VerificationSession) => row.assignedToId === context.userId || may(context, 'verification.perform', row.hotelId);
export async function verificationDetail(context: HotelContext, id: string) {
  const data = (await col('verifications').doc(id).get()).data() as VerificationSession | undefined;
  if (!data || data.organizationId !== context.organizationId || !(may(context, 'verification.view', data.hotelId) || data.assignedToId === context.userId)) throw new HotelRuleError('That verification was not found.', 404);
  const index = indexLocations(await locations(context.organizationId));
  return { session: { ...data, id }, places: Object.fromEntries([...new Set(data.lines.flatMap((line) => [line.locationId, line.foundLocationId]).filter((entry): entry is string => Boolean(entry)))].map((place) => [place, locationPath(place, index)])), canWork: canWork(context, data) };
}

export async function startVerification(context: HotelContext, body: Body) {
  const org = context.organizationId;
  const hotelId = String(body.hotelId ?? '');
  const hotel = await hotelById(context, hotelId);
  need(context, 'verification.perform', hotelId);
  const places = await locations(org);
  const index = indexLocations(places);
  const place = body.locationId ? index.get(String(body.locationId)) : null;
  if (body.locationId && place?.hotelId !== hotelId) throw new HotelRuleError('Choose a place in this hotel.');
  const kind = body.kind === 'stock' ? 'stock' : 'asset';
  if (kind === 'stock' && place?.type !== 'store') throw new HotelRuleError('Choose the store to count.', 400, { fields: { locationId: 'Choose the store to count.' } });
  const assignee = body.assignedToId ? (await userDirectory()).get(String(body.assignedToId)) : undefined;
  if (body.assignedToId && !assignee?.active) throw new HotelRuleError('Choose who carries it out.');
  const dueDate = str(body, 'dueDate', 10);
  const blank = { result: null, found: null, foundLocationId: null, note: null, byName: null, at: null };
  let lines: VerifyLine[];
  if (kind === 'stock') {
    const items = new Map((await stockItems(org)).map((item) => [item.id, item]));
    lines = (await balances(org)).filter((row) => row.storeId === place!.id && items.has(row.itemId)).map((row) => ({ id: row.itemId, code: items.get(row.itemId)!.code, name: items.get(row.itemId)!.name, locationId: place!.id, expected: row.onHand, ...blank }));
  } else {
    lines = (await assets(org)).filter((asset) => asset.hotelId === hotelId && !GONE_STATUSES.includes(asset.status) && asset.status !== 'in_transit' && !asset.atVendorId && (!place || isWithin(asset.locationId, place.id, index))).map((asset) => ({ id: asset.id, code: asset.code, name: asset.name, locationId: asset.locationId, expected: asset.quantity, ...blank }));
  }
  if (!lines.length) throw new HotelRuleError(`There is nothing on the register ${place ? `for ${place.name}` : 'at this hotel'} to verify.`);
  if (lines.length > MAX_LINES) throw new HotelRuleError(`That is ${lines.length} assets. Verify one building or floor at a time (at most ${MAX_LINES}).`);
  lines.sort((a, b) => locationPath(a.locationId, index).localeCompare(locationPath(b.locationId, index), undefined, { numeric: true }) || a.name.localeCompare(b.name));
  const id = requestId(body);
  const open = (await verifications(org)).find((row) => row.id !== id && row.hotelId === hotelId && row.kind === kind && row.locationId === (place?.id ?? null) && ['open', 'submitted'].includes(row.status));
  if (open) throw new HotelRuleError(`${open.number} is already open for the same place.`, 409);
  const session = await db().runTransaction(async (tx) => {
    const ref = col('verifications').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { ...existing.data(), id } as VerificationSession;
    const { number, take } = await nextNumber(tx, context, 'PV', hotel.code);
    take();
    const next: VerificationSession = { ...stampNew(context), id, number, kind, hotelId, locationId: place?.id ?? null, scopeName: place ? locationPath(place.id, index) : hotel.name, dueDate, assignedToId: assignee?.id ?? null, assignedToName: assignee?.name ?? null, status: 'open', lines, unregistered: [], approvalId: null, submittedAt: null, applied: 0, appliedAt: null };
    tx.set(ref, next);
    history(tx, context, { type: 'verification', id, ref: number, hotelId, action: 'Started verification', after: { scope: next.scopeName, lines: lines.length } });
    return next;
  });
  touched('verifications');
  if (session.assignedToId) afterDeliver(context, [{ userIds: [session.assignedToId], type: 'assignment', title: `Verify ${session.scopeName}`, body: `${session.number}: ${session.lines.length} item(s)${dueDate ? `, by ${dueDate}` : ''}.`, link: `/hotel-management/verification?id=${id}`, hotelId }]);
  afterLog(context, 'Start Physical Verification', id, session.number, { lines: session.lines.length });
  return { session };
}

export async function verificationAction(context: HotelContext, id: string, body: Body) {
  const action = String(body.action ?? '');
  const org = context.organizationId;
  const index = indexLocations(await locations(org));
  const note = str(body, 'note');
  const photos = await checkedFiles(context, body.files);
  if (action === 'apply') {
    const current = (await verificationDetail(context, id)).session;
    if (current.status !== 'approved') throw new HotelRuleError('It has not been approved.', 409);
    need(context, 'verification.approve', current.hotelId);
    return { session: await applyCorrections(context, id) };
  }
  const { row, messages } = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<VerificationSession>(tx, context, 'verifications', id, 'verification');
    const next = { ...current, ...stampEdit(context) };
    let messages: HotelMessage[] = [];
    if (action === 'cancel') {
      need(context, 'verification.perform', current.hotelId);
      if (!['open', 'submitted', 'rejected'].includes(current.status)) throw new HotelRuleError('It is already finished.', 409);
      if (!note) throw new HotelRuleError('Say why it is cancelled.', 400, { fields: { note: 'Say why it is cancelled.' } });
      if (current.status === 'submitted') withdrawApproval(tx, context, current.approvalId);
      next.status = 'cancelled';
    } else {
      if (!canWork(context, current)) throw new HotelRuleError('This verification is assigned to someone else.', 403);
      if (!['open', 'rejected'].includes(current.status)) throw new HotelRuleError('It has been submitted, so it can no longer change.', 409);
      next.status = 'open';
      if (action === 'mark') {
        // Only the lines sent are touched, so two people can work through one session together.
        const marks = new Map((Array.isArray(body.lines) ? (body.lines as Body[]) : []).map((line) => [String(line.id), line]));
        if (!marks.size) throw new HotelRuleError('Nothing was marked.');
        next.lines = current.lines.map((line) => {
          const mark = marks.get(line.id);
          if (!mark) return line;
          if (current.kind === 'stock') {
            const found = round3(Number(mark.found));
            if (mark.found === '' || mark.found === null || !Number.isFinite(found) || found < 0) throw new HotelRuleError(`Enter how much of ${line.name} there is.`);
            return { ...line, found, result: found === line.expected ? 'found' : 'quantity_mismatch', note: str(mark, 'note', 300), byName: context.userName, at: context.now };
          }
          const result = VERIFY_RESULTS.find((entry) => entry === mark.result) as VerifyResult | undefined;
          if (!result) throw new HotelRuleError(`Say what you found for ${line.code}.`);
          const foundLocationId = result === 'wrong_location' ? str(mark, 'foundLocationId', 100) : null;
          if (result === 'wrong_location' && index.get(foundLocationId ?? '')?.hotelId !== current.hotelId) throw new HotelRuleError(`Say where in this hotel ${line.code} was found.`);
          const found = result === 'quantity_mismatch' ? Number(mark.found) : result === 'missing' ? 0 : line.expected;
          if (result === 'quantity_mismatch' && (!Number.isInteger(found) || found < 1 || found === line.expected)) throw new HotelRuleError(`Enter how many of ${line.code} there are.`);
          return { ...line, result, found, foundLocationId, note: str(mark, 'note', 300), byName: context.userName, at: context.now };
        });
      } else if (action === 'unregistered') {
        if (current.unregistered.length >= 200) throw new HotelRuleError('Too many unregistered assets on one verification.');
        next.unregistered = [...current.unregistered, { description: needText(body, 'description', 'What was found', 300), locationId: str(body, 'locationId', 100) ?? current.locationId, note, files: photos, byName: context.userName, at: context.now }];
      } else if (action === 'submit') {
        const left = current.lines.filter((line) => !line.result).length;
        if (left) throw new HotelRuleError(`${left} item${left === 1 ? ' is' : 's are'} not checked yet.`);
        const differences = current.lines.filter((line) => line.result !== 'found' && line.result !== 'under_repair').length + current.unregistered.length;
        const request = { kind: 'verification' as const, recordId: id, recordRef: current.number, hotelId: current.hotelId, title: `${current.scopeName}: ${differences} difference(s) in ${current.lines.length} item(s)`, amount: 0 };
        const levels = levelsFor(context, request) ?? (differences ? [{ name: 'Approval', userIds: [], roles: [] }] : null);
        next.submittedAt = context.now;
        if (levels) {
          const opened = openApproval(tx, context, request, levels);
          Object.assign(next, { status: 'submitted', approvalId: opened.id });
          messages = await notifyApprovers(context, opened.approval);
        } else Object.assign(next, { status: 'approved', appliedAt: null });
      } else throw new HotelRuleError('Unknown action.');
    }
    tx.set(ref, next);
    if (action !== 'mark') history(tx, context, { type: 'verification', id, ref: current.number, hotelId: current.hotelId, action: `Verification: ${action}`, before: { status: current.status }, after: { status: next.status }, reason: note });
    return { row: next, messages };
  });
  touched('verifications', 'approvals');
  afterDeliver(context, messages);
  if (row.status === 'approved' && !row.appliedAt) return { session: await applyCorrections(context, id) };
  if (action !== 'mark') afterLog(context, `Physical Verification: ${action}`, id, row.number, { status: row.status });
  return { session: row };
}

onDecision('verification', async (tx, context, approval, approved) => {
  const { ref, row } = await readRecord<VerificationSession>(tx, context, 'verifications', approval.recordId, 'verification');
  if (row.status !== 'submitted') throw new HotelRuleError('This verification is no longer waiting for approval.', 409);
  tx.set(ref, { status: approved ? 'approved' : 'rejected', ...stampEdit(context) }, { merge: true });
  touched('verifications');
});

/**
 * Bring the registers in line with what was found, a batch at a time. Each batch and the count of
 * lines done commit together, so a run that stops half way carries on where it left off.
 */
export async function applyCorrections(context: HotelContext, id: string): Promise<VerificationSession> {
  const places = await locations(context.organizationId);
  for (let round = 0; round < 100; round += 1) {
    const session = await db().runTransaction(async (tx) => {
      const { ref, row } = await readRecord<VerificationSession>(tx, context, 'verifications', id, 'verification');
      if (row.status !== 'approved' || row.appliedAt) return row;
      const batch = row.lines.slice(row.applied, row.applied + BATCH);
      const applied = row.applied + batch.length;
      const appliedAt = applied >= row.lines.length ? context.now : null;
      if (row.kind === 'stock') {
        const refs = batch.map((line) => col('balances').doc(`${row.locationId}__${line.id}`));
        const live = await tx.getAll(...refs);
        // The difference found is applied, not the count itself: stock may have moved since.
        const lines = batch.flatMap((line, position): StockLine[] => {
          const difference = round3((line.found ?? line.expected) - line.expected);
          if (difference === 0) return [];
          const balance = live[position].data() as StockBalance | undefined;
          const quantity = difference < 0 ? -Math.min(-difference, balance?.available ?? 0) : difference;
          return quantity === 0 ? [] : [{ itemId: line.id, quantity, rate: balance?.averageCost ?? null, doneQuantity: 0, shortQuantity: 0, note: line.note }];
        });
        const documentId = `${id}_adj_${row.applied}`;
        const hotel = (await properties(context.organizationId)).find((entry) => entry.id === row.hotelId);
        const running = lines.length ? await nextNumber(tx, context, 'ADJ', hotel?.code) : null;
        const posted = running ? await postMovements(tx, context, { documentId, documentNo: running.number }, lines.map((line) => ({ type: line.quantity > 0 ? 'adjust_in' : 'adjust_out', itemId: line.itemId, storeId: row.locationId as string, hotelId: row.hotelId, quantity: Math.abs(line.quantity), rate: line.rate, note: line.note }))) : null;
        if (running && posted) {
          running.take();
          posted.write();
          const document: StockDocument = { ...stampNew(context), id: documentId, number: running.number, type: 'adjustment', status: 'posted', hotelId: row.hotelId, storeId: row.locationId, toHotelId: null, toStoreId: null, hotelIds: [row.hotelId], date: context.today, lines, value: round2(lines.reduce((total, line) => total + Math.abs(line.quantity) * (line.rate ?? 0), 0)), locationId: null, issuedToUserId: null, repairId: null, sourceDocId: null, sourceNumber: row.number, vendorId: null, poReference: null, invoiceNumber: null, invoiceAmount: null, paymentReference: null, reason: `Physical count ${row.number}`, remarks: null, files: [], approvalId: row.approvalId, dispatchedByName: null, dispatchedAt: null, receivedByName: null, receivedAt: null, automatic: false };
          tx.set(col('stockDocs').doc(documentId), document);
        }
      } else {
        const refs = batch.map((line) => col('assets').doc(line.id));
        const live = await tx.getAll(...refs);
        batch.forEach((line, position) => {
          const asset = live[position].data() as HotelAsset | undefined;
          if (!asset || GONE_STATUSES.includes(asset.status)) return;
          const patch: Partial<HotelAsset> = { lastVerifiedAt: line.at };
          // An asset a workflow has moved on since the count is only stamped as verified.
          const free = !asset.activeTransferId && !asset.activeDisposalId && !asset.openRepairIds?.length;
          if (free && line.result === 'damaged') Object.assign(patch, { condition: 'Damaged', status: 'faulty' });
          if (free && line.result === 'missing') patch.status = 'missing';
          if (free && line.result === 'quantity_mismatch' && asset.quantity === line.expected) patch.quantity = line.found as number;
          if (free && line.result === 'wrong_location') Object.assign(patch, { locationId: line.foundLocationId, exactLocation: null });
          if (free && asset.status === 'missing' && ['found', 'wrong_location', 'quantity_mismatch'].includes(line.result ?? '')) patch.status = statusAt(places.find((place) => place.id === (patch.locationId ?? asset.locationId)), { condition: asset.condition }, 'working');
          tx.set(refs[position], { ...patch, ...stampEdit(context) }, { merge: true });
          if (Object.keys(patch).length > 1) history(tx, context, { type: 'asset', id: line.id, ref: asset.code, hotelId: row.hotelId, action: `Corrected by physical verification ${row.number}`, before: asset, after: patch, reason: line.note });
        });
      }
      const patch = { applied, appliedAt, ...stampEdit(context) };
      tx.set(ref, patch, { merge: true });
      return { ...row, ...patch };
    });
    if (session.appliedAt || session.status !== 'approved') {
      touched('verifications', 'assets', 'stockDocs', 'balances');
      afterLog(context, 'Apply Physical Verification', id, session.number);
      return session;
    }
  }
  throw new HotelRuleError('The corrections could not all be applied. Open the verification and choose Apply again.', 500);
}
