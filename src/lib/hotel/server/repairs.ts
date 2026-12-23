import 'server-only';

/**
 * Complaints and repairs, from "it is broken" to a verified repair on the asset's permanent record.
 * The technician it is assigned to needs no permission to work on it; supervisors act with theirs.
 */

import { afterEstimate, coverageOf, HotelRuleError, isOpenRepair, partOf, indexLocations, locationPath, REPAIR_FLOW, repairTotal, replacementReasons, requireStep, type RepairAction } from '../domain';
import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { minutesBetween, PRIORITIES, REPAIR_STATUS_LABEL, round2, round3, GONE_STATUSES, type HotelAsset, type HotelLocation, type HotelRepair, type Priority, type RepairPart, type RepairStatus } from '../types';
import { levelsFor, notifyApprovers, onDecision, openApproval, withdrawApproval } from './approvals';
import { recordHistory } from './assets';
import { amount, checkedFiles, history, hotelById, may, need, needText, nextNumber, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { blockRoom, releaseRoom } from './masters';
import { afterDeliver, afterLog, managersOf, peopleWho, type HotelMessage } from './notify';
import { repairParts } from './stock';
import { approvals, assets, col, contracts, db, locations, properties, repairs, stockItems, touched, vendors } from './store';

const LINK = (id: string) => `/hotel-management/repairs/${id}`;
const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });
const hoursLater = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString();

export async function listRepairs(context: HotelContext, hotelId?: string | null) {
  // Whoever is working on a repair sees it, whatever else they may see.
  const reach = new Set(Object.keys(context.rights.byHotel).filter((id) => may(context, 'repairs.view', id)));
  if (hotelId && !context.rights.byHotel[hotelId]) throw new HotelRuleError('You do not have access to that hotel.', 403);
  const [rows, places, hotels] = await Promise.all([repairs(context.organizationId), locations(context.organizationId), properties(context.organizationId)]);
  const index = indexLocations(places);
  return {
    rows: rows.filter((row) => (!hotelId || row.hotelId === hotelId) && (reach.has(row.hotelId) || row.assignedToId === context.userId || row.createdById === context.userId))
      .map(({ events: _events, ...row }) => { void _events; return { ...row, hotel: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '', location: locationPath(row.locationId, index) }; })
      .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)),
  };
}

const canSee = (context: HotelContext, repair: HotelRepair) => may(context, 'repairs.view', repair.hotelId) || repair.assignedToId === context.userId || repair.createdById === context.userId;

export async function repairDetail(context: HotelContext, repairId: string) {
  const snapshot = await col('repairs').doc(repairId).get();
  const repair = snapshot.exists ? ({ ...snapshot.data(), id: repairId } as HotelRepair) : null;
  if (!repair || repair.organizationId !== context.organizationId || !canSee(context, repair)) throw new HotelRuleError('That repair was not found.', 404);
  const [held, items, places, hotels, trail, requests] = await Promise.all([assets(context.organizationId), stockItems(context.organizationId), locations(context.organizationId), properties(context.organizationId), recordHistory(context, repairId), approvals(context.organizationId)]);
  const asset = held.find((entry) => entry.id === repair.assetId) ?? null;
  return {
    repair, hotel: hotels.find((entry) => entry.id === repair.hotelId)?.name ?? '', location: locationPath(repair.locationId, indexLocations(places)),
    asset: asset ? { id: asset.id, code: asset.code, name: asset.name, status: asset.status, repairCount: asset.repairCount, repairCost: asset.repairCost, purchasePrice: asset.purchasePrice, categoryId: asset.categoryId } : null,
    parts: repair.parts.map((part) => ({ ...part, name: items.find((item) => item.id === part.itemId)?.name ?? 'Item', unit: items.find((item) => item.id === part.itemId)?.unit ?? '', store: places.find((place) => place.id === part.storeId)?.name ?? '' })),
    approval: requests.find((entry) => entry.id === repair.approvalId) ?? null, history: trail,
    actions: (Object.keys(REPAIR_FLOW) as RepairAction[]).filter((action) => (REPAIR_FLOW[action].from as readonly RepairStatus[]).includes(repair.status) && allowed(context, repair, action)),
  };
}

const SUPERVISOR: Partial<Record<RepairAction, 'repairs.assign' | 'repairs.close'>> = { assign: 'repairs.assign', verify: 'repairs.close', send_back: 'repairs.close', reopen: 'repairs.close', cancel: 'repairs.close', beyond_repair: 'repairs.close' };
function allowed(context: HotelContext, repair: HotelRepair, action: RepairAction): boolean {
  const right = SUPERVISOR[action];
  // The person who raised a complaint may take it back before anyone is on it, or say it is broken again.
  if (action === 'cancel' && repair.status === 'reported' && repair.createdById === context.userId) return true;
  if (action === 'reopen' && repair.createdById === context.userId) return true;
  if (right) return may(context, right, repair.hotelId);
  if (action === 'parts' && may(context, 'stock.issue', repair.hotelId)) return true;
  if (action === 'return_parts' && may(context, 'stock.receive', repair.hotelId)) return true;
  if (action === 'parts' || action === 'return_parts') return false;
  return repair.assignedToId === context.userId || may(context, 'repairs.edit', repair.hotelId);
}

/* ── raising ── */

export async function createRepair(context: HotelContext, body: Body) {
  const org = context.organizationId;
  const [held, places] = await Promise.all([assets(org), locations(org)]);
  const picked = body.assetId ? (held.find((entry) => entry.id === body.assetId) ?? null) : null;
  if (body.assetId && !picked) throw fail('assetId', 'That asset was not found.', 404);
  const hotelId = picked?.hotelId ?? String(body.hotelId ?? '');
  const hotel = await hotelById(context, hotelId);
  need(context, 'repairs.create', hotelId);
  const values = await readForm(context, 'repair', { ...body, equipmentName: body.equipmentName || picked?.name, priority: body.priority || 'Normal' });
  const locationId = (values.locationId as string | null) ?? picked?.locationId ?? null;
  const index = indexLocations(places);
  if (locationId && index.get(locationId)?.hotelId !== hotelId) throw fail('locationId', 'Choose a place in this hotel.');
  const breakdownAt = (values.breakdownAt as string | null) ?? context.now;
  if (breakdownAt > context.now) throw fail('breakdownAt', 'The breakdown cannot be in the future.');
  const priority = PRIORITIES.find((entry) => entry === values.priority) as Priority;
  const rule = context.settings.assignmentRules.find((entry) => (!entry.hotelIds.length || entry.hotelIds.includes(hotelId)) && (!entry.categoryIds.length || (picked && entry.categoryIds.includes(picked.categoryId))) && (!entry.complaintCategories.length || entry.complaintCategories.includes(String(values.complaintCategory ?? ''))));
  const technician = rule ? (await userDirectory()).get(rule.technicianId) : undefined;
  const assignee = technician?.active ? technician : undefined;
  const room = partOf(locationId, 'room', index);
  const block = body.blockRoom === true && room !== null;
  const id = requestId(body);
  const cover = coverageOf(picked, await contracts(org), context.today);

  const repair = await db().runTransaction(async (tx) => {
    const ref = col('repairs').doc(id);
    const existing = await tx.get(ref);
    if (existing.exists) return { ...existing.data(), id } as HotelRepair;
    const asset = picked ? (await readRecord<HotelAsset>(tx, context, 'assets', picked.id, 'asset')).row : null;
    if (asset && GONE_STATUSES.includes(asset.status)) throw fail('assetId', `${asset.code} is no longer in use.`, 409);
    if (asset?.openRepairIds.length && body.allowDuplicate !== true) {
      const open = (await tx.get(col('repairs').doc(asset.openRepairIds[0]))).data();
      throw new HotelRuleError(`${asset.code} already has an open complaint, ${open?.number ?? ''} (${open ? REPAIR_STATUS_LABEL[open.status as RepairStatus].toLowerCase() : 'open'}).`, 409, { code: 'open_complaint', repairId: asset.openRepairIds[0] });
    }
    const liveRoom = block && room ? (await readRecord<HotelLocation>(tx, context, 'locations', room.id, 'room')).row : null;
    const { number, take } = await nextNumber(tx, context, 'CMP', hotel.code);
    take();
    const status: RepairStatus = assignee ? 'assigned' : 'reported';
    const next: HotelRepair = {
      ...stampNew(context), id, number, status, hotelId, locationId, assetId: asset?.id ?? null, assetCode: asset?.code ?? null, equipmentName: String(values.equipmentName), categoryId: asset?.categoryId ?? null,
      reportedAt: context.now, breakdownAt, problem: String(values.problem), complaintCategory: (values.complaintCategory as string) ?? null, priority, photos: (values.photos as HotelRepair['photos']) ?? [],
      assignedToId: assignee?.id ?? null, assignedToName: assignee?.name ?? null, assignedAt: assignee ? context.now : null, respondedAt: null, targetAt: hoursLater(context.now, context.settings.sla[priority].resolutionHours), escalationLevel: 0,
      coverage: cover, previousAssetStatus: asset?.status ?? null, inspectionFindings: null, rootCause: null, external: false, vendorId: cover.amc?.vendorId ?? null, vendorSentAt: null, vendorReturnedAt: null, estimatedCost: (values.estimatedCost as number) ?? null, approvalId: null, approvedCost: null,
      parts: [], costs: { labour: 0, transport: 0, other: 0, tax: 0 }, partsCost: 0, totalCost: 0, postedCost: 0, postedDowntime: 0, downtimeMinutes: 0, downSince: breakdownAt, startedAt: null, completedAt: null, closedAt: null, serviceTypes: [], repairWarrantyUntil: null, technicianRemarks: null, verifiedByName: null, verificationNote: null, nextServiceDate: null,
      beforePhotos: [], afterPhotos: [], vendorBill: [], vendorBillNumber: null, paymentReference: null, serviceQuality: null, reopenCount: 0, roomBlocked: Boolean(liveRoom && !liveRoom.blocked),
      events: [{ at: context.now, byId: context.userId, byName: context.userName, action: 'Reported', from: null, to: 'reported', note: null }, ...(assignee ? [{ at: context.now, byId: 'system', byName: 'Assignment rule', action: `Assigned to ${assignee.name}`, from: 'reported' as const, to: 'assigned' as const, note: null }] : [])],
    };
    tx.set(ref, next);
    if (asset) tx.set(col('assets').doc(asset.id), { openRepairIds: [...asset.openRepairIds, id], ...(asset.status === 'in_transit' || asset.status === 'under_repair' ? {} : { status: 'faulty' }), ...stampEdit(context) }, { merge: true });
    if (liveRoom && !liveRoom.blocked) blockRoom(tx, context, liveRoom, `${number}: ${next.equipmentName}`, id);
    history(tx, context, { type: 'repair', id, ref: number, hotelId, action: 'Raised complaint', after: { asset: next.assetCode, problem: next.problem, priority } });
    return next;
  });
  touched('repairs', 'assets', 'locations', 'roomBlocks');
  const urgent = priority === 'Critical' || priority === 'Urgent';
  const text = `${repair.equipmentName}${repair.assetCode ? ` (${repair.assetCode})` : ''} · ${locationPath(locationId, index) || hotel.name}: ${repair.problem}`.slice(0, 300);
  const messages: HotelMessage[] = [{ userIds: await peopleWho(context, 'repairs.assign', hotelId), title: `${priority} complaint ${repair.number}`, body: text, link: LINK(id), severity: priority === 'Critical' ? 'CRITICAL' : urgent ? 'WARNING' : 'INFO', email: priority === 'Critical' && context.settings.notifications.emailCritical, itemId: id, itemRef: repair.number, hotelId, dedupeKey: `repair_new_${id}` }];
  if (repair.assignedToId) messages.push({ userIds: [repair.assignedToId], type: 'assignment', title: `${repair.number} is assigned to you`, body: text, link: LINK(id), severity: urgent ? 'WARNING' : 'INFO', itemId: id, hotelId, dedupeKey: `repair_assign_${id}` });
  afterDeliver(context, messages);
  afterLog(context, 'Raise Repair Complaint', id, repair.number, { asset: repair.assetCode, priority });
  return { repair };
}

/* ── the workflow ── */

onDecision('repair', async (tx, context, approval, approved, note) => {
  const { ref, row } = await readRecord<HotelRepair>(tx, context, 'repairs', approval.recordId, 'repair');
  if (row.status !== 'awaiting_approval') throw new HotelRuleError('This repair is no longer waiting for approval.', 409);
  const to = approved ? afterEstimate(row) : 'inspection';
  tx.set(ref, { status: to, approvedCost: approved ? approval.amount : null, startedAt: to === 'under_repair' ? context.now : row.startedAt, events: [...row.events, { at: context.now, byId: context.userId, byName: context.userName, action: approved ? 'Estimate approved' : 'Estimate rejected', from: row.status, to, note }], ...stampEdit(context) }, { merge: true });
  touched('repairs');
  return row.assignedToId && row.assignedToId !== approval.requestedById ? [{ userIds: [row.assignedToId], title: `${row.number}: estimate ${approved ? 'approved' : 'rejected'}`, body: note ?? row.equipmentName, link: LINK(row.id), hotelId: row.hotelId }] : [];
});

function readPlan(body: Body, places: HotelLocation[], items: { id: string }[], hotelId: string): RepairPart[] {
  const plan = (Array.isArray(body.parts) ? (body.parts as Body[]) : []).slice(0, 50).map((part) => {
    const planned = round3(Number(part.quantity));
    if (!items.some((item) => item.id === part.itemId) || !places.some((place) => place.id === part.storeId && place.type === 'store' && place.hotelId === hotelId)) throw new HotelRuleError('Choose the item and the store for every spare part.');
    if (!(planned > 0)) throw new HotelRuleError('Enter a quantity above zero for every spare part.');
    return { itemId: String(part.itemId), storeId: String(part.storeId), planned, issued: 0, returned: 0, reserved: 0, cost: 0 };
  });
  if (new Set(plan.map((part) => `${part.itemId}|${part.storeId}`)).size !== plan.length) throw new HotelRuleError('List each spare part once.');
  return plan;
}

export async function repairAction(context: HotelContext, repairId: string, body: Body) {
  const action = String(body.action ?? '') as RepairAction;
  const org = context.organizationId;
  const [places, items, vendorRows, directory, hotels] = await Promise.all([locations(org), stockItems(org), vendors(org), userDirectory(), properties(org)]);
  const note = str(body, 'note', 2000);
  const files = { photos: await checkedFiles(context, body.photos), after: await checkedFiles(context, body.afterPhotos), bill: await checkedFiles(context, body.vendorBill) };
  const result = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelRepair>(tx, context, 'repairs', repairId, 'repair');
    if (!canSee(context, row)) throw new HotelRuleError('That repair was not found.', 404);
    requireStep(REPAIR_FLOW, action, row.status, REPAIR_STATUS_LABEL[row.status]);
    if (!allowed(context, row, action)) throw new HotelRuleError(`You are not allowed to do “${REPAIR_FLOW[action].label}” on this repair.`, 403);
    const hotel = hotels.find((entry) => entry.id === row.hotelId)!;
    const asset = row.assetId ? (await readRecord<HotelAsset>(tx, context, 'assets', row.assetId, 'asset')).row : null;
    const room = row.roomBlocked && row.locationId ? partOf(row.locationId, 'room', indexLocations(places)) : null;
    const liveRoom = room ? (await readRecord<HotelLocation>(tx, context, 'locations', room.id, 'room')).row : null;
    const next: HotelRepair = { ...row };
    const assetPatch: Partial<HotelAsset> = {};
    const messages: HotelMessage[] = [];
    const writes: (() => void)[] = [];
    let label: string = REPAIR_FLOW[action].label;
    const to = (status: RepairStatus) => { next.status = status; };
    // An asset with another open complaint stays out of use when this one ends.
    const others = (asset?.openRepairIds ?? []).filter((id) => id !== repairId);
    const restored = () => (others.length ? 'faulty' : asset?.status === 'in_transit' ? 'in_transit' : row.previousAssetStatus && !['faulty', 'under_repair', 'in_transit'].includes(row.previousAssetStatus) ? row.previousAssetStatus : 'working') as HotelAsset['status'];
    const settleDowntime = (until: string) => {
      if (next.downSince) next.downtimeMinutes = row.downtimeMinutes + minutesBetween(next.downSince, until);
      next.downSince = null;
    };
    const finish = () => {
      next.totalCost = repairTotal(next);
      if (asset) Object.assign(assetPatch, { openRepairIds: others, repairCost: round2(asset.repairCost + next.totalCost - row.postedCost), downtimeMinutes: Math.max(0, asset.downtimeMinutes + next.downtimeMinutes - row.postedDowntime), repairCount: asset.repairCount + (row.closedAt ? 0 : 1) });
      next.postedCost = next.totalCost;
      next.postedDowntime = next.downtimeMinutes;
      next.closedAt = context.now;
      if (liveRoom?.blocked?.repairId === repairId) writes.push(() => releaseRoom(tx, context, liveRoom, `${row.number} ${next.status === 'closed' ? 'verified' : 'ended'}`));
      next.roomBlocked = false;
    };

    switch (action) {
      case 'assign': {
        const user = directory.get(String(body.technicianId ?? ''));
        if (!user?.active) throw fail('technicianId', 'Choose a technician.');
        Object.assign(next, { assignedToId: user.id, assignedToName: user.name, assignedAt: context.now });
        if (body.targetAt) {
          const at = Date.parse(String(body.targetAt));
          if (Number.isNaN(at) || at < Date.parse(row.reportedAt)) throw fail('targetAt', 'The target cannot be before the complaint.');
          next.targetAt = new Date(at).toISOString();
        }
        if (['reported', 'reopened', 'assigned'].includes(row.status)) to('assigned');
        label = `Assigned to ${user.name}`;
        messages.push({ userIds: [user.id], type: 'assignment', title: `${row.number} is assigned to you`, body: `${row.priority}: ${row.equipmentName} — ${row.problem}`.slice(0, 300), link: LINK(repairId), itemId: repairId, hotelId: row.hotelId });
        break;
      }
      case 'inspect':
        to('inspection');
        next.respondedAt = row.respondedAt ?? context.now;
        break;
      case 'estimate': {
        next.inspectionFindings = needText(body, 'findings', 'What you found', 4000);
        next.rootCause = needText(body, 'rootCause', 'The cause of failure', 2000);
        next.external = body.external === true;
        next.estimatedCost = amount(body, 'estimatedCost', 'Estimated cost') ?? 0;
        next.beforePhotos = [...row.beforePhotos, ...files.photos];
        if (next.external) {
          if (!vendorRows.some((vendor) => vendor.id === body.vendorId)) throw fail('vendorId', 'Choose the vendor.');
          next.vendorId = String(body.vendorId);
        }
        // Parts already issued (before a rejected estimate or a reopening) stay on the repair.
        const plan = readPlan(body, places, items, row.hotelId);
        next.parts = [...row.parts.map((part) => ({ ...part, planned: part.issued - part.returned }))];
        for (const part of plan) {
          const known = next.parts.find((entry) => entry.itemId === part.itemId && entry.storeId === part.storeId);
          if (known) known.planned = round3(known.planned + part.planned);
          else next.parts.push(part);
        }
        const request = { kind: 'repair' as const, recordId: repairId, recordRef: row.number, hotelId: row.hotelId, title: `${row.equipmentName}: ${next.rootCause}`.slice(0, 200), amount: next.estimatedCost, categoryId: row.categoryId };
        // Within what was already approved, a repeated estimate needs no second approval.
        const levels = row.approvedCost !== null && next.estimatedCost <= row.approvedCost ? null : levelsFor(context, request);
        if (levels) {
          const opened = openApproval(tx, context, request, levels);
          next.approvalId = opened.id;
          to('awaiting_approval');
          messages.push(...(await notifyApprovers(context, opened.approval)));
        } else {
          to(afterEstimate(next));
          if (next.status === 'under_repair') next.startedAt = row.startedAt ?? context.now;
        }
        if (asset && asset.status !== 'in_transit') assetPatch.status = 'under_repair';
        if (next.status === 'awaiting_parts') messages.push({ userIds: await peopleWho(context, 'stock.issue', row.hotelId), title: `${row.number} needs spare parts`, body: `${next.parts.length} item(s) for ${row.equipmentName}`, link: LINK(repairId), hotelId: row.hotelId });
        break;
      }
      case 'parts':
      case 'return_parts': {
        const returning = action === 'return_parts';
        const wanted = (Array.isArray(body.lines) ? (body.lines as Body[]) : []).map((line) => ({ itemId: String(line.itemId), storeId: String(line.storeId), quantity: round3(Number(line.quantity)) })).filter((line) => line.quantity !== 0);
        if (!wanted.length || wanted.some((line) => !(line.quantity > 0))) throw new HotelRuleError('Enter the quantity of each part.');
        if (new Set(wanted.map((line) => `${line.itemId}|${line.storeId}`)).size !== wanted.length) throw new HotelRuleError('List each spare part once.');
        next.parts = row.parts.map((part) => ({ ...part }));
        const lines = wanted.map((line) => {
          let part = next.parts.find((entry) => entry.itemId === line.itemId && entry.storeId === line.storeId);
          if (!part) {
            if (returning || !places.some((place) => place.id === line.storeId && place.type === 'store' && place.hotelId === row.hotelId)) throw new HotelRuleError('That part was not issued from that store for this repair.');
            part = { itemId: line.itemId, storeId: line.storeId, planned: line.quantity, issued: 0, returned: 0, reserved: 0, cost: 0 };
            next.parts.push(part);
          }
          const held = round3(part.issued - part.returned);
          if (returning && line.quantity > held) throw new HotelRuleError(`Only ${held} can be returned.`, 409);
          return { ...line, part, fromReserved: 0, rate: returning ? round2(part.cost / held) : null };
        });
        const issued = await repairParts(tx, context, row, hotel.code, requestId(body), returning ? 'return' : 'issue', lines);
        if (issued.duplicate) return { row, messages: [], label: '', duplicate: true };
        lines.forEach(({ part, quantity }, index) => {
          const value = Math.abs(issued.entries[index].value);
          if (returning) Object.assign(part, { returned: round3(part.returned + quantity), planned: round3(Math.max(0, part.planned - quantity)), cost: round2(Math.max(0, part.cost - value)) });
          else Object.assign(part, { issued: round3(part.issued + quantity), cost: round2(part.cost + value) });
        });
        writes.push(issued.write);
        next.partsCost = round2(next.parts.reduce((total, part) => total + part.cost, 0));
        next.totalCost = repairTotal(next);
        if (!returning && row.status === 'awaiting_parts') {
          to(afterEstimate(next));
          if (next.status === 'under_repair') next.startedAt = row.startedAt ?? context.now;
          if (next.status !== 'awaiting_parts' && row.assignedToId) messages.push({ userIds: [row.assignedToId], title: `Parts for ${row.number} are issued`, body: row.equipmentName, link: LINK(repairId), hotelId: row.hotelId });
        }
        break;
      }
      case 'start':
        if (row.status === 'awaiting_parts' && afterEstimate(row) === 'awaiting_parts' && !note) throw fail('note', 'Planned parts are not issued yet. Say why the repair starts without them.');
        if (row.external) next.vendorSentAt = row.vendorSentAt ?? context.now;
        next.startedAt = row.startedAt ?? context.now;
        to('under_repair');
        break;
      case 'test':
        if (row.external) next.vendorReturnedAt = context.now;
        to('testing');
        break;
      case 'test_failed':
        if (!note) throw fail('note', 'Say what the test showed.');
        to('under_repair');
        break;
      case 'repaired':
        next.completedAt = context.now;
        settleDowntime(context.now);
        to('repaired');
        break;
      case 'submit': {
        next.costs = { labour: amount(body, 'labour', 'Labour') ?? 0, transport: amount(body, 'transport', 'Transport') ?? 0, other: amount(body, 'other', 'Other expenses') ?? 0, tax: amount(body, 'tax', 'Tax') ?? 0 };
        next.totalCost = repairTotal(next);
        next.technicianRemarks = str(body, 'remarks', 4000);
        next.afterPhotos = [...row.afterPhotos, ...files.after];
        next.vendorBill = [...row.vendorBill, ...files.bill];
        next.vendorBillNumber = str(body, 'vendorBillNumber', 100) ?? row.vendorBillNumber;
        next.paymentReference = str(body, 'paymentReference', 100) ?? row.paymentReference;
        next.serviceTypes = [...new Set((Array.isArray(body.serviceTypes) ? body.serviceTypes : []).map((entry) => String(entry).slice(0, 80)))].slice(0, 20);
        for (const [key, target] of [['repairWarrantyUntil', 'repairWarrantyUntil'], ['nextServiceDate', 'nextServiceDate']] as const) {
          const value = str(body, key, 10);
          if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw fail(key, 'That is not a valid date.');
          next[target] = value;
        }
        to('awaiting_verification');
        const limit = row.approvedCost ?? null;
        messages.push({ userIds: await peopleWho(context, 'repairs.close', row.hotelId), title: `${row.number} is ready to verify`, body: `${row.equipmentName} · ₹${next.totalCost.toLocaleString('en-IN')}${limit !== null && next.totalCost > limit ? ` (approved ₹${limit.toLocaleString('en-IN')})` : ''}`, link: LINK(repairId), hotelId: row.hotelId });
        break;
      }
      case 'verify': {
        // Whoever did the work does not sign it off — unless the company allows self-approval.
        if (!context.settings.allowSelfApproval && row.assignedToId === context.userId) throw new HotelRuleError('You did this repair, so someone else must verify it.', 403);
        const quality = body.serviceQuality === undefined || body.serviceQuality === null || body.serviceQuality === '' ? null : Number(body.serviceQuality);
        if (quality !== null && !(quality >= 1 && quality <= 5)) throw fail('serviceQuality', 'Rate from 1 to 5.');
        Object.assign(next, { verifiedByName: context.userName, verificationNote: note, serviceQuality: quality });
        to('closed');
        finish();
        if (asset) Object.assign(assetPatch, { status: restored(), condition: ['Damaged', 'Unusable', 'Poor'].includes(asset.condition) ? 'Fair' : asset.condition, lastServiceDate: context.today, ...(next.nextServiceDate ? { nextServiceDate: next.nextServiceDate } : {}) });
        messages.push({ userIds: [row.createdById, ...(row.assignedToId ? [row.assignedToId] : [])], title: `${row.number} is closed`, body: `${row.equipmentName} is repaired and verified.`, link: LINK(repairId), hotelId: row.hotelId });
        break;
      }
      case 'send_back':
        if (!note) throw fail('note', 'Say what still needs doing.');
        to('under_repair');
        next.downSince = context.now;
        if (row.assignedToId) messages.push({ userIds: [row.assignedToId], title: `${row.number} was sent back`, body: note, link: LINK(repairId), severity: 'WARNING', hotelId: row.hotelId });
        break;
      case 'reopen':
        if (!note) throw fail('note', 'Say what is wrong again.');
        if (row.closedAt && (Date.parse(context.now) - Date.parse(row.closedAt)) / 86_400_000 > context.settings.reopenDays) throw new HotelRuleError(`A repair can be reopened for ${context.settings.reopenDays} days. Raise a new complaint.`, 409);
        if (asset && GONE_STATUSES.includes(asset.status)) throw new HotelRuleError('The asset is no longer in use.', 409);
        Object.assign(next, { reopenCount: row.reopenCount + 1, downSince: context.now, completedAt: null, verifiedByName: null, escalationLevel: 0, targetAt: hoursLater(context.now, context.settings.sla[row.priority].resolutionHours), previousAssetStatus: asset?.status ?? row.previousAssetStatus });
        to('reopened');
        if (asset) Object.assign(assetPatch, { status: 'faulty', openRepairIds: [...new Set([...asset.openRepairIds, repairId])] });
        messages.push({ userIds: [...(row.assignedToId ? [row.assignedToId] : []), ...(await peopleWho(context, 'repairs.assign', row.hotelId))], title: `${row.number} is reopened`, body: `${row.equipmentName}: ${note}`, link: LINK(repairId), severity: 'WARNING', hotelId: row.hotelId });
        break;
      case 'beyond_repair':
        if (!note) throw fail('note', 'Say why it is not worth repairing.');
        if (row.status === 'awaiting_approval') writes.push(() => withdrawApproval(tx, context, row.approvalId));
        to('beyond_repair');
        settleDowntime(context.now);
        next.verificationNote = note;
        finish();
        if (asset) Object.assign(assetPatch, { status: 'faulty', condition: 'Unusable', replacementFlag: { reason: `${row.number}: ${note}`, at: context.now, byName: context.userName } });
        messages.push({ userIds: await managersOf(context, row.hotelId), title: `${row.equipmentName} is beyond economical repair`, body: note, link: LINK(repairId), severity: 'WARNING', hotelId: row.hotelId });
        break;
      case 'cancel':
        if (!note) throw fail('note', 'Say why it is cancelled.');
        if (row.parts.some((part) => part.issued > part.returned)) throw new HotelRuleError('Return the issued spare parts first.', 409);
        if (row.closedAt) throw new HotelRuleError('A repair that was closed before cannot be cancelled. Finish or verify it.', 409);
        if (row.status === 'awaiting_approval') writes.push(() => withdrawApproval(tx, context, row.approvalId));
        to('cancelled');
        next.downSince = null;
        next.verificationNote = note;
        if (asset) Object.assign(assetPatch, { openRepairIds: others, status: restored() });
        if (liveRoom?.blocked?.repairId === repairId) writes.push(() => releaseRoom(tx, context, liveRoom, `${row.number} cancelled`));
        next.roomBlocked = false;
        break;
    }
    if (asset && Object.keys(assetPatch).length) {
      if (isOpenRepair(row) && !isOpenRepair(next)) {
        const reasons = replacementReasons({ ...asset, ...assetPatch }, context.settings.replacement);
        if (reasons.length && !asset.replacementFlag && !assetPatch.replacementFlag) {
          assetPatch.replacementFlag = { reason: reasons.join('; '), at: context.now, byName: 'Replacement thresholds' };
          messages.push({ userIds: await managersOf(context, row.hotelId), title: `Assess ${asset.code} for replacement`, body: reasons.join('; '), link: `/hotel-management/assets/${asset.id}`, hotelId: row.hotelId });
        }
      }
      tx.set(col('assets').doc(asset.id), { ...assetPatch, ...stampEdit(context) }, { merge: true });
      if (assetPatch.status && assetPatch.status !== asset.status) history(tx, context, { type: 'asset', id: asset.id, ref: asset.code, hotelId: asset.hotelId, action: `${label} (${row.number})`, before: asset, after: assetPatch, reason: note });
    }
    next.events = [...row.events, { at: context.now, byId: context.userId, byName: context.userName, action: label, from: row.status, to: next.status, note }].slice(-200);
    Object.assign(next, stampEdit(context));
    writes.forEach((write) => write());
    tx.set(ref, next);
    history(tx, context, { type: 'repair', id: repairId, ref: row.number, hotelId: row.hotelId, action: label, before: { ...row }, after: { ...next }, reason: note });
    return { row: next, messages, label, duplicate: false };
  });
  touched('repairs', 'assets', 'approvals', 'locations', 'roomBlocks', 'stockDocs', 'balances');
  if (!result.duplicate) {
    afterDeliver(context, result.messages);
    afterLog(context, `Repair: ${REPAIR_FLOW[action].label}`, repairId, result.row.number, { status: result.row.status, note });
  }
  return { repair: result.row };
}
