import 'server-only';

/**
 * Preventive maintenance. A schedule covers one asset or every asset of a category at a hotel; the
 * daily job turns each due date into one task per asset. A task's id is its schedule, asset and due
 * date (or hour reading), so the same occurrence can never be created twice.
 */

import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { HotelRuleError, nextOccurrence } from '../domain';
import { addDays, GONE_STATUSES, stripUndefined, type Frequency, type HotelAsset, type MaintenanceSchedule, type WorkOrder } from '../types';
import { amount, checkedFiles, history, hotelById, may, need, nextNumber, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog, peopleWho, type HotelMessage } from './notify';
import { assets, categories, col, db, properties, schedules, touched, vendors, workOrders } from './store';

const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });
/** Tasks appear this many days before they are due, so they can be planned. */
export const LEAD_DAYS = 7;

export async function listMaintenance(context: HotelContext, hotelId?: string | null) {
  const reach = new Set(Object.keys(context.rights.byHotel).filter((id) => may(context, 'maintenance.view', id)));
  if (hotelId && !context.rights.byHotel[hotelId]) throw new HotelRuleError('You do not have access to that hotel.', 403);
  const [plans, orders] = await Promise.all([schedules(context.organizationId), workOrders(context.organizationId)]);
  const at = (row: { hotelId: string }) => !hotelId || row.hotelId === hotelId;
  return {
    schedules: plans.filter((row) => at(row) && reach.has(row.hotelId)).sort((a, b) => (a.nextDue ?? '9').localeCompare(b.nextDue ?? '9')),
    orders: orders.filter((row) => at(row) && (reach.has(row.hotelId) || row.technicianId === context.userId)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
  };
}

export async function saveSchedule(context: HotelContext, body: Body, scheduleId?: string) {
  const org = context.organizationId;
  const existing = scheduleId ? (await schedules(org)).find((row) => row.id === scheduleId) : null;
  if (scheduleId && !existing) throw new HotelRuleError('That schedule was not found.', 404);
  const hotelId = existing?.hotelId ?? String(body.hotelId ?? '');
  await hotelById(context, hotelId);
  need(context, 'maintenance.edit', hotelId);
  const values = await readForm(context, 'schedule', scheduleId ? body : { active: true, ...body });
  if (Boolean(values.assetId) === Boolean(values.categoryId)) throw fail('assetId', 'Choose one asset, or one category — not both.');
  const target = values.assetId ? (await assets(org)).find((asset) => asset.id === values.assetId) : null;
  if (values.assetId && target?.hotelId !== hotelId) throw fail('assetId', 'Choose an asset of this hotel.');
  if (values.categoryId && !(await categories(org)).some((category) => category.id === values.categoryId)) throw fail('categoryId', 'Choose a category from the list.');
  const frequency = values.frequency as Frequency;
  if (frequency === 'Custom interval' && !values.intervalDays) throw fail('intervalDays', 'Say every how many days.');
  if (frequency === 'Operating hours' && !values.intervalHours) throw fail('intervalHours', 'Say every how many operating hours.');
  if (values.technicianId && !(await userDirectory()).get(String(values.technicianId))?.active) throw fail('technicianId', 'Choose a technician.');
  if (values.vendorId && !(await vendors(org)).some((vendor) => vendor.id === values.vendorId)) throw fail('vendorId', 'Choose a vendor from the list.');
  const id = scheduleId ?? requestId(body);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('schedules').doc(id);
    const before = (await tx.get(ref)).data() as MaintenanceSchedule | undefined;
    if (!scheduleId && before) return { ...before, id };
    const retimed = !before || before.startDate !== values.startDate || before.frequency !== frequency || before.intervalDays !== values.intervalDays;
    // Tasks already created stay; a changed rhythm starts again from its first due date still ahead.
    const nextDue = frequency === 'Operating hours' ? null : retimed ? (before ? nextOccurrence(String(values.startDate), frequency, values.intervalDays as number | null, addDays(context.today, -1)) : String(values.startDate)) : before.nextDue;
    const next = { ...(before ?? { ...stampNew(context), lastHours: {} }), ...values, id, hotelId, nextDue, ...stampEdit(context) } as MaintenanceSchedule;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'schedule', id, ref: next.name, hotelId, action: before ? 'Edited schedule' : 'Added schedule', before: before as unknown as Body, after: next as unknown as Body });
    return next;
  });
  touched('schedules');
  afterLog(context, scheduleId ? 'Edit Maintenance Schedule' : 'Add Maintenance Schedule', id, saved.name);
  await generateTasks(context, [saved]);
  return { schedule: saved };
}

const MAX_CATCH_UP = 3;

/** Creates the tasks now due (or due within the lead time). Safe to run as often as you like. */
export async function generateTasks(context: HotelContext, only?: MaintenanceSchedule[]): Promise<{ created: number }> {
  const org = context.organizationId;
  const [plans, held, hotels, directory] = await Promise.all([only ?? schedules(org), assets(org), properties(org), userDirectory()]);
  const horizon = addDays(context.today, LEAD_DAYS);
  let created = 0;
  const messages: HotelMessage[] = [];
  for (const plan of plans) {
    const hotel = hotels.find((entry) => entry.id === plan.hotelId);
    if (!plan.active || !hotel?.active) continue;
    const covered = held.filter((asset) => asset.hotelId === plan.hotelId && (plan.assetId ? asset.id === plan.assetId : asset.categoryId === plan.categoryId) && !GONE_STATUSES.includes(asset.status) && !['missing', 'in_store', 'awaiting_installation', 'awaiting_disposal'].includes(asset.status));
    const due: { asset: HotelAsset; date: string; key: string; hours?: number }[] = [];
    let nextDue = plan.nextDue;
    if (plan.frequency === 'Operating hours') {
      const every = plan.intervalHours ?? 0;
      for (const asset of covered) {
        const since = plan.lastHours?.[asset.id] ?? 0;
        if (every > 0 && asset.meterHours !== null && asset.meterHours - since >= every) due.push({ asset, date: context.today, key: `h${Math.floor(asset.meterHours / every)}`, hours: asset.meterHours });
      }
    } else {
      // After a long pause only the last few missed dates are raised, not a year of daily tasks.
      const dates: string[] = [];
      for (let guard = 0; nextDue && nextDue <= horizon && guard < 5000; guard += 1) {
        // A task repeated more often than the lead time is raised on its day, not a week early.
        if (['Daily'].includes(plan.frequency) && nextDue > context.today) break;
        dates.push(nextDue);
        nextDue = nextOccurrence(plan.startDate, plan.frequency, plan.intervalDays, nextDue);
      }
      const past = dates.filter((date) => date < context.today).slice(-MAX_CATCH_UP);
      for (const date of [...past, ...dates.filter((entry) => entry >= context.today)]) for (const asset of covered) due.push({ asset, date, key: date });
    }
    const technician = plan.technicianId ? directory.get(plan.technicianId) : undefined;
    let made = 0;
    for (let start = 0; start < due.length; start += 100) {
      const batch = due.slice(start, start + 100);
      made += await db().runTransaction(async (tx) => {
        const refs = batch.map((entry) => col('workOrders').doc(`${plan.id}_${entry.asset.id}_${entry.key}`));
        const present = await tx.getAll(...refs);
        const fresh = batch.map((entry, index) => ({ ...entry, ref: refs[index], exists: present[index].exists })).filter((entry) => !entry.exists);
        if (!fresh.length) return 0;
        const { number, take } = await nextNumber(tx, context, 'PM', hotel.code);
        take();
        fresh.forEach((entry, index) => {
          const order: WorkOrder = { ...stampNew(context), id: entry.ref.id, number: fresh.length > 1 ? `${number}/${index + 1}` : number, status: 'scheduled', scheduleId: plan.id, scheduleName: plan.name, hotelId: plan.hotelId, assetId: entry.asset.id, assetCode: entry.asset.code, assetName: entry.asset.name, locationId: entry.asset.locationId, dueDate: entry.date, serviceType: plan.serviceType, checklist: plan.checklist.map((text) => ({ text, done: false, note: null })), technicianId: plan.technicianId, technicianName: technician?.name ?? null, vendorId: plan.vendorId, result: null, cost: 0, photos: [], startedAt: null, completedAt: null, verifiedAt: null, verifiedByName: null, skipReason: null };
          tx.set(entry.ref, order);
        });
        return fresh.length;
      });
    }
    created += made;
    const lastHours = { ...(plan.lastHours ?? {}), ...Object.fromEntries(due.filter((entry) => entry.hours !== undefined).map((entry) => [entry.asset.id, entry.hours as number])) };
    if (nextDue !== plan.nextDue || due.some((entry) => entry.hours !== undefined)) await col('schedules').doc(plan.id).set({ nextDue, lastHours, updatedAt: context.now }, { merge: true });
    if (made) messages.push({ userIds: plan.technicianId ? [plan.technicianId] : await peopleWho(context, 'maintenance.edit', plan.hotelId), title: `${made} maintenance task${made === 1 ? '' : 's'}: ${plan.name}`, body: `${hotel.name}. Due ${due[due.length - 1].date}.`, link: '/hotel-management/maintenance', hotelId: plan.hotelId, dedupeKey: `pm_${plan.id}_${due[due.length - 1].key}` });
  }
  touched('workOrders', 'schedules');
  afterDeliver(context, messages);
  return { created };
}

const FLOW: Record<string, WorkOrder['status'][]> = { start: ['scheduled'], complete: ['scheduled', 'in_progress'], verify: ['completed'], send_back: ['completed'], skip: ['scheduled', 'in_progress'], assign: ['scheduled', 'in_progress'] };

export async function workOrderAction(context: HotelContext, orderId: string, body: Body) {
  const action = String(body.action ?? '');
  const photos = await checkedFiles(context, body.photos);
  const note = str(body, 'note', 2000);
  const directory = await userDirectory();
  const { row, messages } = await db().runTransaction(async (tx) => {
    const { ref, row: current } = await readRecord<WorkOrder>(tx, context, 'workOrders', orderId, 'task');
    if (!Object.hasOwn(FLOW, action)) throw new HotelRuleError('Unknown action.');
    if (!FLOW[action].includes(current.status)) throw new HotelRuleError('This task has moved on. Reload to see where it stands.', 409);
    const mine = current.technicianId === context.userId;
    const next: WorkOrder = { ...current, ...stampEdit(context) };
    const messages: HotelMessage[] = [];
    const { row: asset } = await readRecord<HotelAsset>(tx, context, 'assets', current.assetId, 'asset');
    if (['start', 'complete'].includes(action) && !mine) need(context, 'maintenance.perform', current.hotelId);
    if (action === 'start') Object.assign(next, { status: 'in_progress', startedAt: context.now });
    else if (action === 'complete') {
      const ticks = new Map((Array.isArray(body.checklist) ? (body.checklist as Body[]) : []).map((line) => [Number(line.index), line]));
      next.checklist = current.checklist.map((line, index) => ({ ...line, done: ticks.get(index)?.done === true, note: str(ticks.get(index) ?? {}, 'note', 300) }));
      const open = next.checklist.filter((line) => !line.done && !line.note);
      if (open.length) throw new HotelRuleError(`Tick every step, or say why it was not done: ${open[0].text}.`);
      if (!note) throw fail('note', 'Say what was done and found.');
      Object.assign(next, { status: 'completed', result: note, cost: amount(body, 'cost', 'Cost') ?? 0, photos: [...current.photos, ...photos], startedAt: current.startedAt ?? context.now, completedAt: context.now });
      messages.push({ userIds: await peopleWho(context, 'maintenance.verify', current.hotelId), title: `${current.number} is ready to verify`, body: `${current.scheduleName}: ${current.assetName}`, link: `/hotel-management/maintenance?id=${orderId}`, hotelId: current.hotelId });
    } else if (action === 'verify') {
      need(context, 'maintenance.verify', current.hotelId);
      if (mine && !context.settings.allowSelfApproval) throw new HotelRuleError('You did this task, so someone else must verify it.', 403);
      Object.assign(next, { status: 'verified', verifiedAt: context.now, verifiedByName: context.userName });
      const plan = (await schedules(context.organizationId)).find((entry) => entry.id === current.scheduleId);
      const upcoming = plan?.active && plan.nextDue && plan.nextDue > current.dueDate ? plan.nextDue : null;
      tx.set(col('assets').doc(asset.id), { lastServiceDate: String(current.completedAt).slice(0, 10), nextServiceDate: upcoming, ...stampEdit(context) }, { merge: true });
    } else if (action === 'send_back') {
      need(context, 'maintenance.verify', current.hotelId);
      if (!note) throw fail('note', 'Say what still needs doing.');
      Object.assign(next, { status: 'in_progress', completedAt: null });
      if (current.technicianId) messages.push({ userIds: [current.technicianId], title: `${current.number} was sent back`, body: note, link: `/hotel-management/maintenance?id=${orderId}`, severity: 'WARNING', hotelId: current.hotelId });
    } else if (action === 'skip') {
      need(context, 'maintenance.edit', current.hotelId);
      if (!note) throw fail('note', 'Say why it is skipped.');
      Object.assign(next, { status: 'skipped', skipReason: note });
    } else {
      need(context, 'maintenance.edit', current.hotelId);
      const user = directory.get(String(body.technicianId ?? ''));
      if (!user?.active) throw fail('technicianId', 'Choose a technician.');
      Object.assign(next, { technicianId: user.id, technicianName: user.name });
      messages.push({ userIds: [user.id], type: 'assignment', title: `${current.number} is assigned to you`, body: `${current.scheduleName}: ${current.assetName}, due ${current.dueDate}`, link: `/hotel-management/maintenance?id=${orderId}`, hotelId: current.hotelId });
    }
    tx.set(ref, next);
    history(tx, context, { type: 'work_order', id: orderId, ref: current.number, hotelId: current.hotelId, action: `Task: ${action.replace('_', ' ')}`, before: current as unknown as Body, after: next as unknown as Body, reason: note });
    return { row: next, messages };
  });
  touched('workOrders', 'assets');
  afterDeliver(context, messages);
  afterLog(context, `Maintenance Task: ${action.replace('_', ' ')}`, orderId, row.number, { status: row.status });
  return { order: row };
}
