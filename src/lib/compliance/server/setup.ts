import 'server-only';

/** Principal employers, POs, who is deployed on them, and the module's settings. */

import { getCompanyProfile } from '@/lib/company-profile-server';
import { hrAiConfigured } from '@/lib/hr-ai-server';
import { DEFAULT_ATTENDANCE_MAP, type DayCode } from '../attendance';
import { touchesMonth } from '../dates';
import { DEFAULT_DUE_DAY, DEFAULT_RULES, defaultProfile, REGISTERS } from '../defaults';
import type { PayColumn } from '../pay';
import { deploymentPatchSchema, deploySchema, labourSchema, orderPatchSchema, orderSchema, principalSchema, settingsSchema } from '../schemas';
import { isLabourId, isLocked, LABOUR_ID_PREFIX, type ComplianceOrder, type CompliancePack, type CompliancePerson, type Deployment, type HistoryEntry, type Principal } from '../types';
import { clean, col, ComplianceError, db, historyEntry, logAfter, need, note, parse, record, records, stampEdit, stampNew, type ComplianceContext } from './context';
import { labourNoFor, peopleFacts } from './people';

/* ── settings ── */

export interface ComplianceSettings {
  /** greytHR's attendance codes → the registers'. */
  attendance: Record<string, DayCode>;
  /** greytHR's pay items → Form A's columns, for the ones their name does not settle. */
  payItems: Record<string, PayColumn>;
  challanReading: boolean;
  dueSoonDays: number;
  /** What greytHR has sent so far, so Settings can list it: item → INCOME / DEDUCT. */
  seenPayItems: Record<string, string>;
  seenCodes: string[];
}

export async function settingsFor(context: ComplianceContext): Promise<ComplianceSettings> {
  const data = ((await col('settings').doc(context.organizationId).get()).data() ?? {}) as Partial<ComplianceSettings>;
  return {
    attendance: { ...DEFAULT_ATTENDANCE_MAP, ...(data.attendance ?? {}) },
    payItems: data.payItems ?? {},
    challanReading: data.challanReading !== false,
    dueSoonDays: typeof data.dueSoonDays === 'number' ? data.dueSoonDays : 5,
    seenPayItems: data.seenPayItems ?? {},
    seenCodes: data.seenCodes ?? [],
  };
}

export async function saveSettings(context: ComplianceContext, body: unknown) {
  need(context, 'setup');
  const input = parse(settingsSchema, body);
  // Each section sends its own part, whole, so a mapping taken off really goes; the rest is left alone.
  const ref = col('settings').doc(context.organizationId);
  await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() ?? {};
    tx.set(ref, clean({ ...before, ...input, organizationId: context.organizationId, ...stampEdit(context) }));
  });
  logAfter(context, 'Edited settings', context.organizationId, 'Labour Compliance settings');
  return { settings: await settingsFor(context) };
}

/** Remember greytHR's names for things, so Settings can offer them. Names only, never amounts. */
export async function rememberSeen(context: ComplianceContext, payItems: Record<string, string>, codes: readonly string[]): Promise<void> {
  const ref = col('settings').doc(context.organizationId);
  await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() ?? {};
    const seenCodes = [...new Set([...(before.seenCodes ?? []), ...codes])].sort();
    const seenPayItems = { ...(before.seenPayItems ?? {}), ...payItems };
    if (seenCodes.length === (before.seenCodes ?? []).length && Object.keys(seenPayItems).length === Object.keys(before.seenPayItems ?? {}).length) return;
    tx.set(ref, { ...before, seenCodes, seenPayItems, organizationId: context.organizationId });
  });
}

/* ── what every screen needs ── */

export async function bootstrap(context: ComplianceContext) {
  const [principals, orders, settings, company] = await Promise.all([records<Principal>(context, 'principals'), records<ComplianceOrder>(context, 'orders'), settingsFor(context), getCompanyProfile()]);
  return {
    rights: context.rights,
    today: context.today,
    principals: principals.sort((a, b) => a.shortName.localeCompare(b.shortName)),
    orders: orders.map(({ id, poNumber, title, shortName, principalId, status, startDate, endDate, placeOfWork }) => ({ id, poNumber, title, shortName, principalId, status, startDate, endDate, placeOfWork }))
      .sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || a.shortName.localeCompare(b.shortName)),
    registers: REGISTERS,
    settings,
    canReadChallans: settings.challanReading && hrAiConfigured(),
    // A new PO starts from these; all of it can be changed on the PO.
    newOrder: {
      submissionDueDay: DEFAULT_DUE_DAY, rules: DEFAULT_RULES, profile: defaultProfile(),
      establishment: company.legalName, establishmentFormal: company.legalName.toUpperCase(), contractor: [company.legalName, ...(company.addressLines ?? [])].filter(Boolean).join(', '),
    },
  };
}

/* ── principal employers ── */

export async function savePrincipal(context: ComplianceContext, body: unknown, id?: string) {
  need(context, 'setup');
  const input = parse(principalSchema, body);
  const all = await records<Principal>(context, 'principals');
  if (id && !all.some((entry) => entry.id === id)) throw new ComplianceError('That principal employer was not found.', 404);
  if (all.some((entry) => entry.id !== id && entry.shortName.toLowerCase() === input.shortName.toLowerCase())) throw new ComplianceError(`${input.shortName} is already on the list.`, 409, { shortName: 'Already on the list.' });
  const ref = id ? col('principals').doc(id) : col('principals').doc();
  const before = all.find((entry) => entry.id === id);
  const saved = clean({ ...(before ?? stampNew(context)), ...input, ...stampEdit(context), id: ref.id }) as Principal;
  await ref.set(saved);
  logAfter(context, before ? 'Edited principal employer' : 'Added principal employer', ref.id, input.shortName);
  return { principal: saved };
}

/* ── POs ── */

export async function saveOrder(context: ComplianceContext, body: unknown, id?: string) {
  need(context, 'setup');
  const orders = await records<ComplianceOrder>(context, 'orders');
  const before = orders.find((entry) => entry.id === id);
  if (id && !before) throw new ComplianceError('That PO was not found.', 404);
  const input = before ? parse(orderPatchSchema, body) : parse(orderSchema, body);
  const next = { ...(before ?? stampNew(context)), ...input, ...stampEdit(context) } as ComplianceOrder;
  if (next.endDate && next.endDate < next.startDate) throw new ComplianceError('The end date is before the start date.', 400, { endDate: 'Before the start date.' });
  await record<Principal>(context, 'principals', next.principalId, 'principal employer');
  const clash = (field: 'poNumber' | 'shortName', message: string) => {
    if (orders.some((entry) => entry.id !== id && entry[field].trim().toLowerCase() === next[field].trim().toLowerCase())) throw new ComplianceError(message, 409, { [field]: message });
  };
  clash('poNumber', `PO ${next.poNumber} is already here.`);
  // Two POs' files would be told apart by nothing else.
  clash('shortName', `Another PO's files already start with "${next.shortName}".`);
  const ref = id ? col('orders').doc(id) : col('orders').doc();
  const saved = clean({ ...next, id: ref.id });
  await ref.set(saved);
  const parts = before ? Object.keys(input).filter((key) => JSON.stringify(input[key as keyof typeof input]) !== JSON.stringify(before[key as keyof ComplianceOrder])) : [];
  if (!before || parts.length) await note(context, { orderId: ref.id, packId: null, month: null, action: before ? 'Edited PO setup' : 'Added PO', detail: parts.map((part) => SETUP_PART[part] ?? part).join(', ') }, saved.shortName);
  return { order: saved };
}
const SETUP_PART: Record<string, string> = {
  poNumber: 'PO number', title: 'title', shortName: 'short name', principalId: 'principal employer', placeOfWork: 'place of work', contractor: 'contractor', establishment: 'establishment name', establishmentFormal: 'establishment name in full',
  startDate: 'start date', endDate: 'end date', vendorCode: 'vendor code', status: 'status', submissionDueDay: 'due day', wageRates: 'wage rates', rules: 'PF and ESI rules', profile: 'checklist',
};

export async function orderDetail(context: ComplianceContext, id: string) {
  const [order, deployments, history] = await Promise.all([record<ComplianceOrder>(context, 'orders', id, 'PO'), deploymentsOf(context, id), historyOf(context, 'orderId', id)]);
  const facts = await peopleFacts(context, deployments.map((entry) => entry.employeeId));
  return {
    order,
    deployments: deployments.map((entry) => { const person = facts.get(entry.employeeId); return { ...entry, employeeName: person?.name || entry.employeeName, designation: person?.designation ?? '', inMirror: Boolean(person), labour: isLabourId(entry.employeeId) }; }),
    history: history.filter((entry) => !entry.packId),
  };
}

export async function deploymentsOf(context: ComplianceContext, orderId: string): Promise<Deployment[]> {
  return (await records<Deployment>(context, 'deployments')).filter((entry) => entry.orderId === orderId).sort((a, b) => a.serial - b.serial);
}

/** A PO's or a pack's history, newest first. */
export async function historyOf(context: ComplianceContext, field: 'orderId' | 'packId', id: string): Promise<HistoryEntry[]> {
  const snapshot = await col('history').where(field, '==', id).get();
  return snapshot.docs.map((doc) => ({ ...(doc.data() as HistoryEntry), id: doc.id })).filter((entry) => entry.organizationId === context.organizationId).sort((a, b) => b.at.localeCompare(a.at));
}

/* ── deployments ── */

export async function deploy(context: ComplianceContext, orderId: string, body: unknown) {
  need(context, 'setup');
  const input = parse(deploySchema, body);
  const [order, all, facts] = await Promise.all([record<ComplianceOrder>(context, 'orders', orderId, 'PO'), records<Deployment>(context, 'deployments'), peopleFacts(context, input.employeeIds)]);
  const existing = all.filter((entry) => entry.orderId === orderId);
  if (order.endDate && input.from > order.endDate) throw new ComplianceError('That is after the PO ends.', 400, { from: 'After the PO ends.' });
  let serial = Math.max(0, ...existing.map((entry) => entry.serial));
  const batch = db().batch();
  const added: string[] = [];
  const skipped: string[] = [];
  for (const employeeId of new Set(input.employeeIds)) {
    const person = facts.get(employeeId);
    // Still deployed here on that date, or gone from the employee list.
    if (!person || existing.some((entry) => entry.employeeId === employeeId && (!entry.to || entry.to >= input.from))) { skipped.push(person?.name ?? employeeId); continue; }
    const ref = col('deployments').doc();
    // A labourer's terms are kept nowhere but on their deployments, so the last one's come with them.
    const last = person.labour ? all.filter((entry) => entry.employeeId === employeeId).sort((a, b) => a.from.localeCompare(b.from)).at(-1) : undefined;
    batch.set(ref, clean({
      ...stampNew(context), id: ref.id, orderId, employeeId, employeeNo: person.employeeNo, employeeName: person.name, from: input.from, to: null, serial: (serial += 1), group: last?.group ?? input.group, wageType: last?.wageType ?? input.wageType, skill: last?.skill || input.skill,
      pf: last?.pf ?? true, esi: last?.esi ?? 'auto', paySource: person.labour || input.wageType === 'daily' ? 'rules' : 'greythr', attendance: person.labour ? 'manual' : 'greythr',
      salary: last?.salary ?? { basic: 0, da: 0, hra: 0, conv: 0, spl: 0 }, otherAllowance: last?.otherAllowance ?? 0, dayRate: last?.dayRate ?? 0,
    } satisfies Deployment));
    added.push(person.name);
  }
  if (added.length) {
    batch.set(col('history').doc(), historyEntry(context, { orderId, packId: null, month: null, action: 'Deployed people', detail: added.join(', ').slice(0, 1500) }));
    await batch.commit();
    logAfter(context, 'Deployed people', orderId, order.shortName, { count: added.length });
  }
  return { added: added.length, skipped };
}

/** Somebody who is not in greytHR: their record and their place on the PO, saved together or not at all. */
export async function addLabour(context: ComplianceContext, orderId: string, body: unknown) {
  need(context, 'setup');
  const input = parse(labourSchema, body);
  const [order, existing] = await Promise.all([record<ComplianceOrder>(context, 'orders', orderId, 'PO'), deploymentsOf(context, orderId)]);
  if (order.endDate && input.terms.from > order.endDate) throw new ComplianceError('That is after the PO ends.', 400, { 'terms.from': 'After the PO ends.' });
  const person = col('people').doc(`${LABOUR_ID_PREFIX}${col('people').doc().id}`);
  const place = col('deployments').doc();
  const fields = Object.fromEntries(Object.entries(input.details).filter(([, value]) => value)) as CompliancePerson['fields'];
  const labourNo = await db().runTransaction(async (tx) => {
    const number = await labourNoFor(tx, context, person.id, input.labour.labourNo, fields.aadhaar);
    tx.set(person, clean({ ...stampNew(context), id: person.id, fields, labour: { ...input.labour, labourNo: number } } satisfies CompliancePerson));
    tx.set(place, clean({
      ...stampNew(context), ...input.terms, id: place.id, orderId, employeeId: person.id, employeeNo: number, employeeName: input.labour.name, to: null, serial: Math.max(0, ...existing.map((entry) => entry.serial)) + 1, paySource: 'rules', attendance: 'manual',
    } satisfies Deployment));
    tx.set(col('history').doc(), historyEntry(context, { orderId, packId: null, month: null, action: 'Added labour', detail: `${input.labour.name}, ${number}` }));
    return number;
  });
  logAfter(context, 'Added labour', orderId, order.shortName, { labourNo });
  return { employeeId: person.id, deploymentId: place.id, labourNo };
}

export async function saveDeployment(context: ComplianceContext, id: string, body: unknown) {
  need(context, 'setup');
  const input = parse(deploymentPatchSchema, body);
  const before = await record<Deployment>(context, 'deployments', id, 'deployment');
  const next: Deployment = { ...before, ...input, ...stampEdit(context), ...(isLabourId(before.employeeId) ? { paySource: 'rules', attendance: 'manual' } : {}) };
  if (next.to && next.to < next.from) throw new ComplianceError('The last day is before the first day.', 400, { to: 'Before the first day.' });
  const others = (await deploymentsOf(context, before.orderId)).filter((entry) => entry.id !== id && entry.employeeId === before.employeeId);
  if (others.some((entry) => entry.from <= (next.to ?? '9999') && next.from <= (entry.to ?? '9999'))) throw new ComplianceError(`${before.employeeName} is already on this PO in those dates.`, 409, { from: 'Overlaps another period on this PO.' });
  await col('deployments').doc(id).set(clean(next));
  const ended = before.to !== next.to && next.to;
  await note(context, { orderId: before.orderId, packId: null, month: null, action: ended ? 'Ended deployment' : 'Edited deployment', detail: ended ? `${before.employeeName}, last day ${next.to}` : before.employeeName }, before.employeeName);
  return { deployment: next };
}

/** For somebody added by mistake. A person who has left the PO is ended, not removed: old months need them. */
export async function removeDeployment(context: ComplianceContext, id: string) {
  need(context, 'setup');
  const before = await record<Deployment>(context, 'deployments', id, 'deployment');
  const packs = (await records<CompliancePack>(context, 'packs')).filter((pack) => pack.orderId === before.orderId && isLocked(pack.status) && touchesMonth(before, pack.month));
  if (packs.length) throw new ComplianceError(`${before.employeeName} is in a submitted pack, so give this deployment a last day instead.`, 409);
  const batch = db().batch();
  batch.delete(col('deployments').doc(id));
  // Added by mistake and on no other PO: the identity numbers typed for them go too.
  const elsewhere = isLabourId(before.employeeId) && (await records<Deployment>(context, 'deployments')).some((entry) => entry.id !== id && entry.employeeId === before.employeeId);
  if (isLabourId(before.employeeId) && !elsewhere) batch.delete(col('people').doc(before.employeeId));
  await batch.commit();
  await note(context, { orderId: before.orderId, packId: null, month: null, action: 'Removed deployment', detail: before.employeeName }, before.employeeName);
  return { ok: true };
}
