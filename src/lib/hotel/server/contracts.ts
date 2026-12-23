import 'server-only';

/** AMC contracts with their visits and renewals, and warranty claims. */

import { coverageOf, HotelRuleError, visitDates } from '../domain';
import { daysBetween, stripUndefined, type AmcContract, type AmcVisit, type HotelAsset, type WarrantyClaim } from '../types';
import { amount, history, hotelById, hotelsFor, need, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterLog } from './notify';
import { assets, col, contracts, db, properties, touched, vendors, warrantyClaims } from './store';

const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });

export async function listContracts(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'contracts.view', hotelId);
  const [rows, vendorRows, hotels, held] = await Promise.all([contracts(context.organizationId), vendors(context.organizationId), properties(context.organizationId), assets(context.organizationId)]);
  return {
    rows: rows.filter((row) => reach.has(row.hotelId)).map((row) => ({
      ...row, vendor: vendorRows.find((vendor) => vendor.id === row.vendorId)?.name ?? '', hotel: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '', daysLeft: daysBetween(context.today, row.endDate),
      covered: held.filter((asset) => coverageOf(asset, [row], context.today).amc).length, done: row.visits.filter((visit) => visit.status === 'completed').length, pending: row.visits.filter((visit) => visit.status === 'pending').length,
    })).sort((a, b) => a.endDate.localeCompare(b.endDate)),
  };
}

export async function listWarranties(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'contracts.view', hotelId);
  const [held, claims, hotels] = await Promise.all([assets(context.organizationId), warrantyClaims(context.organizationId), properties(context.organizationId)]);
  return {
    rows: held.filter((asset) => reach.has(asset.hotelId) && asset.warrantyExpiry && !['disposed', 'retired'].includes(asset.status)).map((asset) => ({ id: asset.id, code: asset.code, name: asset.name, categoryId: asset.categoryId, hotelId: asset.hotelId, hotel: hotels.find((hotel) => hotel.id === asset.hotelId)?.name ?? '', provider: asset.warrantyProvider, start: asset.warrantyStart, expiry: asset.warrantyExpiry as string, terms: (asset.warrantyTerms as string) ?? null, components: (asset.coveredComponents as string) ?? null, exclusions: (asset.warrantyExclusions as string) ?? null, daysLeft: daysBetween(context.today, asset.warrantyExpiry as string), claims: claims.filter((claim) => claim.assetId === asset.id).length })).sort((a, b) => a.expiry.localeCompare(b.expiry)),
    claims: claims.filter((claim) => reach.has(claim.hotelId)).sort((a, b) => b.claimDate.localeCompare(a.claimDate)),
  };
}

const plannedVisits = (start: string, end: string, count: number): AmcVisit[] => visitDates(start, end, count).map((date) => ({ date, status: 'pending', doneOn: null, note: null }));

export async function saveContract(context: HotelContext, body: Body, contractId?: string) {
  const org = context.organizationId;
  const existing = contractId ? (await contracts(org)).find((row) => row.id === contractId) : null;
  if (contractId && !existing) throw new HotelRuleError('That contract was not found.', 404);
  const hotelId = existing?.hotelId ?? String(body.hotelId ?? '');
  await hotelById(context, hotelId);
  need(context, 'contracts.edit', hotelId);
  const values = await readForm(context, 'amc', contractId ? body : { active: true, ...body });
  if (String(values.endDate) <= String(values.startDate)) throw fail('endDate', 'The contract must end after it starts.');
  if (!(await vendors(org)).some((vendor) => vendor.id === values.vendorId)) throw fail('vendorId', 'Choose the service provider.');
  const assetIds = (values.assetIds as string[]) ?? [];
  const held = new Map((await assets(org)).map((asset) => [asset.id, asset]));
  if (assetIds.some((id) => held.get(id)?.hotelId !== hotelId)) throw fail('assetIds', 'Every asset must be at this hotel.');
  if (!assetIds.length && !(values.categoryIds as string[] | undefined)?.length) throw fail('assetIds', 'Choose the assets, or the categories, the contract covers.');
  if ((await contracts(org)).some((row) => row.id !== contractId && row.vendorId === values.vendorId && row.number.toLowerCase() === String(values.number).toLowerCase())) throw fail('number', 'This contract number is already recorded for the vendor.', 409);
  const id = contractId ?? requestId(body);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('contracts').doc(id);
    const before = (await tx.get(ref)).data() as AmcContract | undefined;
    if (!contractId && before) return { ...before, id };
    const count = Number(values.visitsPerYear ?? 0);
    const replan = !before || before.startDate !== values.startDate || before.endDate !== values.endDate || Number(before.visitsPerYear ?? 0) !== count;
    // Visits already made stay; only the ones still to come are planned again.
    const done = (before?.visits ?? []).filter((visit) => visit.status !== 'pending');
    const visits = replan ? [...done, ...plannedVisits(String(values.startDate), String(values.endDate), count).slice(done.length)] : before.visits;
    const next = { ...(before ?? { ...stampNew(context), renewals: [] }), ...values, id, hotelId, assetIds, categoryIds: (values.categoryIds as string[]) ?? [], visits, ...stampEdit(context) } as AmcContract;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'amc', id, ref: next.number, hotelId, action: before ? 'Edited AMC' : 'Added AMC', before, after: next });
    return next;
  });
  touched('contracts');
  afterLog(context, contractId ? 'Edit AMC Contract' : 'Add AMC Contract', id, saved.number);
  return { contract: saved };
}

export async function contractAction(context: HotelContext, contractId: string, body: Body) {
  const row = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<AmcContract>(tx, context, 'contracts', contractId, 'contract');
    need(context, 'contracts.edit', current.hotelId);
    const patch: Partial<AmcContract> = {};
    let label: string;
    if (body.action === 'visit') {
      const index = Number(body.index);
      const visit = current.visits[index];
      if (!visit) throw new HotelRuleError('That visit was not found.', 404);
      const status = (['completed', 'missed', 'pending'] as const).find((entry) => entry === body.status);
      if (!status) throw new HotelRuleError('Say whether the visit was made.');
      const doneOn = status === 'completed' ? (str(body, 'doneOn', 10) ?? context.today) : null;
      if (doneOn && doneOn > context.today) throw fail('doneOn', 'The visit date is in the future.');
      patch.visits = current.visits.map((entry, position) => (position === index ? { ...entry, status, doneOn, note: str(body, 'note') } : entry));
      label = `Service visit ${index + 1} ${status}`;
    } else if (body.action === 'renew') {
      const startDate = str(body, 'startDate', 10) ?? '';
      const endDate = str(body, 'endDate', 10) ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate <= startDate) throw fail('endDate', 'Enter the new period: it must end after it starts.');
      if (startDate <= current.startDate) throw fail('startDate', 'The new period must start after the present one.');
      const value = amount(body, 'value', 'Contract value');
      Object.assign(patch, { startDate, endDate, value, active: true, renewals: [...current.renewals, { startDate: current.startDate, endDate: current.endDate, value: current.value, at: context.now, byName: context.userName }], visits: plannedVisits(startDate, endDate, Number(current.visitsPerYear ?? 0)) });
      label = 'Renewed AMC';
    } else throw new HotelRuleError('Unknown action.');
    tx.set(ref, { ...patch, ...stampEdit(context) }, { merge: true });
    history(tx, context, { type: 'amc', id: contractId, ref: current.number, hotelId: current.hotelId, action: label, before: current, after: patch, reason: str(body, 'note') });
    return { ...current, ...patch };
  });
  touched('contracts');
  afterLog(context, body.action === 'renew' ? 'Renew AMC Contract' : 'Record AMC Visit', contractId, row.number);
  return { contract: row };
}

export async function saveClaim(context: HotelContext, body: Body, claimId?: string) {
  const values = await readForm(context, 'claim', body);
  const id = claimId ?? requestId(body);
  const repairId = str(body, 'repairId', 100);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('claims').doc(id);
    const before = (await tx.get(ref)).data() as WarrantyClaim | undefined;
    if (claimId && before?.organizationId !== context.organizationId) throw new HotelRuleError('That claim was not found.', 404);
    if (!claimId && before) return { ...before, id };
    const { row: asset } = await readRecord<HotelAsset>(tx, context, 'assets', String(before?.assetId ?? values.assetId), 'asset');
    need(context, 'contracts.edit', before?.hotelId ?? asset.hotelId);
    const claimed = String(values.claimDate);
    if (!before && !(asset.warrantyExpiry && asset.warrantyExpiry >= claimed && (!asset.warrantyStart || asset.warrantyStart <= claimed))) throw fail('claimDate', asset.warrantyExpiry ? `The warranty of ${asset.code} did not cover that date.` : `${asset.code} has no warranty recorded.`, 409);
    const next = { ...(before ?? { ...stampNew(context), repairId }), ...values, id, assetId: asset.id, assetCode: asset.code, hotelId: before?.hotelId ?? asset.hotelId, ...stampEdit(context) } as WarrantyClaim;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'claim', id, ref: next.claimNumber ?? asset.code, hotelId: next.hotelId, action: before ? 'Updated warranty claim' : 'Raised warranty claim', before: before as unknown as Body, after: next as unknown as Body });
    return next;
  });
  touched('claims');
  afterLog(context, claimId ? 'Update Warranty Claim' : 'Raise Warranty Claim', id, saved.assetCode);
  return { claim: saved };
}
