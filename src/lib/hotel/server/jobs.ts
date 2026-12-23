import 'server-only';

/**
 * The scheduled work (docs/hotel-management.md lists the timetable). Every job may run twice, late,
 * or on two servers at once: each reminder and record is claimed under a key before it is sent.
 */

import { isOpenRepair, isOverdueRepair, lowStock, openQuantity, expiryMilestone } from '../domain';
import { maintenanceSpend } from '../reports';
import { addDays, dateKey, daysBetween, GONE_STATUSES, REPAIR_STATUS_LABEL, round2, sum, type HotelRepair, type StockDocument } from '../types';
import { namedApprovers } from './approvals';
import { stampEdit, systemContext, type HotelContext } from './context';
import { generateTasks } from './maintenance';
import { deliver, managersOf, once, peopleWho, type HotelMessage } from './notify';
import { figures, reportData } from './overview';
import { blankDocument, saveRequest } from './stock';
import { approvals, assets, balances, col, contracts, db, properties, repairs, stockDocuments, stockItems, touched, transfers, verifications, workOrders } from './store';

type Job = (context: HotelContext) => Promise<Record<string, number>>;
const HOUR = 3_600_000;

/** Which of these keys are new; they are taken in the same go. */
async function claimNew(keys: string[], now: string): Promise<Set<string>> {
  const fresh = new Set<string>();
  const safe = (key: string) => key.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 300);
  for (let start = 0; start < keys.length; start += 100) {
    const chunk = [...new Set(keys.slice(start, start + 100))];
    const taken = await db().runTransaction(async (tx) => {
      const refs = chunk.map((key) => col('jobRuns').doc(safe(key)));
      const found = await tx.getAll(...refs);
      const open = chunk.filter((_, index) => !found[index].exists);
      open.forEach((key) => tx.set(col('jobRuns').doc(safe(key)), { key, at: now }));
      return open;
    });
    taken.forEach((key) => fresh.add(key));
  }
  return fresh;
}
const sendAll = async (context: HotelContext, messages: HotelMessage[]) => { for (const message of messages) await deliver(context, message); return messages.length; };
const listed = (lines: string[], limit = 8) => [...lines.slice(0, limit), ...(lines.length > limit ? [`and ${lines.length - limit} more`] : [])].join('\n');

/* ── hourly ── */

/** Raises an overdue repair one level at a time, and nudges complaints nobody has answered. */
const escalate: Job = async (context) => {
  const messages: HotelMessage[] = [];
  let escalated = 0;
  const hotels = await properties(context.organizationId);
  for (const repair of (await repairs(context.organizationId)).filter(isOpenRepair)) {
    const link = `/hotel-management/repairs/${repair.id}`;
    const base = { link, itemId: repair.id, itemRef: repair.number, hotelId: repair.hotelId };
    const waited = (Date.parse(context.now) - Date.parse(repair.assignedAt ?? repair.reportedAt)) / HOUR;
    if (!repair.respondedAt && ['reported', 'assigned'].includes(repair.status) && waited >= context.settings.sla[repair.priority].responseHours) {
      const supervisors = await peopleWho(context, 'repairs.assign', repair.hotelId);
      messages.push({ ...base, userIds: repair.assignedToId ? [repair.assignedToId, ...supervisors] : supervisors, title: `${repair.number} has had no response`, body: `${repair.priority}: ${repair.equipmentName} — ${repair.assignedToId ? `assigned to ${repair.assignedToName}, not started` : 'not assigned to anyone'}.`, severity: 'WARNING', dedupeKey: `response_${repair.id}_${repair.assignedToId ?? 'none'}` });
    }
    const late = (Date.parse(context.now) - Date.parse(repair.targetAt)) / HOUR;
    const level = late < 0 ? 0 : context.settings.escalationHours.filter((hours) => late >= hours).length;
    if (level <= repair.escalationLevel) continue;
    const raised = await db().runTransaction(async (tx) => {
      const ref = col('repairs').doc(repair.id);
      const live = (await tx.get(ref)).data() as HotelRepair | undefined;
      if (!live || !isOpenRepair(live) || live.escalationLevel >= level || live.targetAt !== repair.targetAt) return false;
      tx.set(ref, { escalationLevel: level, events: [...live.events, { at: context.now, byId: 'system', byName: 'System', action: `Overdue: escalated to level ${level}`, from: live.status, to: live.status, note: null }], ...stampEdit(context) }, { merge: true });
      return true;
    });
    if (!raised) continue;
    escalated += 1;
    const seniors = (hotels.find((hotel) => hotel.id === repair.hotelId)?.members ?? []).filter((member) => member.role === 'Director' || member.role === 'Group Hotel Manager').map((member) => member.userId);
    const tiers = [[...(await peopleWho(context, 'repairs.assign', repair.hotelId)), repair.assignedToId ?? ''], await managersOf(context, repair.hotelId), context.settings.escalationUserIds.length ? context.settings.escalationUserIds : seniors];
    messages.push({ ...base, userIds: tiers.slice(0, level).flat(), title: `${repair.number} is overdue`, body: `${repair.priority}: ${repair.equipmentName} — ${REPAIR_STATUS_LABEL[repair.status].toLowerCase()}, ${Math.max(1, Math.round(late))} hours past its target.`, severity: level > 1 ? 'CRITICAL' : 'WARNING', email: context.settings.notifications.emailCritical && level > 1, dedupeKey: `escalate_${repair.id}_${repair.targetAt}_${level}` });
  }
  if (escalated) touched('repairs');
  await sendAll(context, messages);
  return { escalated, reminders: messages.length };
};

/* ── daily ── */

const maintenance: Job = async (context) => generateTasks(context);

/** Warranties and AMCs at each milestone, AMC visits a week ahead, and stock at its reorder level. */
const alerts: Job = async (context) => {
  const org = context.organizationId;
  const days = context.settings.expiryAlertDays;
  const [hotels, held, amcs, items, stock, documents] = await Promise.all([properties(org), assets(org), contracts(org), stockItems(org), balances(org), stockDocuments(org)]);
  const found: { key: string; hotelId: string; kind: 'warranty' | 'amc' | 'visit'; line: string; link: string }[] = [];
  const milestone = (expiry: string) => { const left = daysBetween(context.today, expiry); return left < 0 ? (left >= -7 ? 'expired' : null) : expiryMilestone(expiry, context.today, days); };
  const when = (expiry: string) => { const left = daysBetween(context.today, expiry); return left < 0 ? `expired on ${expiry}` : left === 0 ? 'ends today' : `ends in ${left} day${left === 1 ? '' : 's'} (${expiry})`; };
  for (const asset of held) {
    if (!asset.warrantyExpiry || GONE_STATUSES.includes(asset.status)) continue;
    const at = milestone(asset.warrantyExpiry);
    if (at !== null) found.push({ key: `warranty_${asset.id}_${asset.warrantyExpiry}_${at}`, hotelId: asset.hotelId, kind: 'warranty', line: `${asset.code} ${asset.name}: ${when(asset.warrantyExpiry)}`, link: '/hotel-management/warranties' });
  }
  for (const contract of amcs) {
    if (contract.active === false) continue;
    const at = milestone(contract.endDate);
    if (at !== null) found.push({ key: `amc_${contract.id}_${contract.endDate}_${at}`, hotelId: contract.hotelId, kind: 'amc', line: `AMC ${contract.number}: ${when(contract.endDate)}`, link: '/hotel-management/amc' });
    for (const visit of contract.visits) if (visit.status === 'pending' && visit.date >= context.today && visit.date <= addDays(context.today, 7)) found.push({ key: `visit_${contract.id}_${visit.date}`, hotelId: contract.hotelId, kind: 'visit', line: `AMC ${contract.number}: service visit due ${visit.date}`, link: '/hotel-management/amc' });
  }
  const fresh = await claimNew(found.map((entry) => entry.key), context.now);
  const messages: HotelMessage[] = [];
  const title = { warranty: 'Warranties ending', amc: 'AMCs to renew', visit: 'AMC visits this week' };
  for (const hotel of hotels.filter((entry) => entry.active)) {
    for (const kind of ['warranty', 'amc', 'visit'] as const) {
      const rows = found.filter((entry) => entry.hotelId === hotel.id && entry.kind === kind && fresh.has(entry.key));
      if (rows.length) messages.push({ userIds: [...(await peopleWho(context, 'contracts.edit', hotel.id)), ...(await managersOf(context, hotel.id))], title: `${title[kind]}: ${hotel.name}`, body: listed(rows.map((row) => row.line)), link: rows[0].link, severity: 'WARNING', hotelId: hotel.id });
    }
  }

  let requisitions = 0;
  const low = lowStock(items, stock);
  for (const hotel of hotels.filter((entry) => entry.active)) {
    const own = low.filter((entry) => entry.hotelId === hotel.id);
    if (!own.length) continue;
    const name = (id: string) => items.find((item) => item.id === id);
    // Told again when an item gets worse, and at most once a month while nothing changes.
    const news = await claimNew(own.map((entry) => `low_${hotel.id}_${entry.itemId}_${entry.level}_${context.today.slice(0, 7)}`), context.now);
    const lines = own.filter((entry) => news.has(`low_${hotel.id}_${entry.itemId}_${entry.level}_${context.today.slice(0, 7)}`));
    if (lines.length) messages.push({ userIds: [...(await peopleWho(context, 'stock.receive', hotel.id)), ...(await managersOf(context, hotel.id))], title: `Low stock at ${hotel.name}`, body: listed(lines.map((entry) => `${name(entry.itemId)?.name}: ${entry.available} ${name(entry.itemId)?.unit} left`)), link: '/hotel-management/inventory?low=1', severity: 'WARNING', hotelId: hotel.id });
    if (!context.settings.autoPurchaseRequisitions) continue;
    const coming = new Set(documents.filter((document) => document.type === 'purchase_requisition' && document.hotelId === hotel.id && ['draft', 'requested', 'approved', 'ordered', 'partially_received'].includes(document.status)).flatMap((document) => document.lines.filter((line) => openQuantity(line) > 0).map((line) => line.itemId)));
    const wanted = own.filter((entry) => !coming.has(entry.itemId));
    if (!wanted.length) continue;
    const document: StockDocument = {
      ...blankDocument(context, `auto_${hotel.id}_${context.today.replaceAll('-', '')}`, 'purchase_requisition', {}, hotel.id), status: 'draft', automatic: true, reason: 'Stock is at or below its reorder level',
      lines: wanted.slice(0, 200).map((entry) => { const item = name(entry.itemId)!; return { itemId: entry.itemId, quantity: item.reorderQuantity || Math.max(1, Math.ceil(Math.max(item.reorderLevel, item.minimumLevel) * 2 - entry.available)), rate: item.standardRate, doneQuantity: 0, shortQuantity: 0, note: null }; }),
    };
    const { document: saved } = await saveRequest(context, document, hotel.code);
    if (await once(`autopr_${saved.id}`, context.now)) {
      requisitions += 1;
      messages.push({ userIds: await peopleWho(context, 'stock.request', hotel.id), title: `${saved.number} is drafted for you`, body: `${saved.lines.length} item(s) at or below their reorder level. Check and submit it.`, link: `/hotel-management/inventory?view=requests&id=${saved.id}`, hotelId: hotel.id });
    }
  }
  await sendAll(context, messages);
  return { expiring: fresh.size, requisitions, messages: messages.length };
};

/** One reminder a day to each person for what waits on them. */
const reminders: Job = async (context) => {
  const org = context.organizationId;
  const [waiting, hotels, work, orders, moves, checks] = await Promise.all([approvals(org), properties(org), repairs(org), workOrders(org), transfers(org), verifications(org)]);
  const lists = new Map<string, { title: string; link: string; lines: string[] }>();
  const add = (kind: string, userId: string | null | undefined, title: string, link: string, line: string) => {
    if (!userId) return;
    const key = `${kind}|${userId}`;
    const entry = lists.get(key) ?? { title, link, lines: [] };
    entry.lines.push(line);
    lists.set(key, entry);
  };
  const old = (iso: string | null, hours: number) => Boolean(iso && Date.parse(context.now) - Date.parse(iso) >= hours * HOUR);
  for (const approval of waiting.filter((row) => row.status === 'pending' && old(row.updatedAt, 24))) {
    for (const userId of await namedApprovers(context, approval, hotels)) if (context.settings.allowSelfApproval || userId !== approval.requestedById) add('approval', userId, 'Requests waiting for your approval', '/hotel-management/approvals', `${approval.recordRef}: ${approval.title}`);
  }
  for (const repair of work.filter((row) => isOverdueRepair(row, context.now))) add('repair', repair.assignedToId, 'Your overdue repairs', '/hotel-management/repairs?mine=1', `${repair.number}: ${repair.equipmentName}`);
  for (const order of orders.filter((row) => ['scheduled', 'in_progress'].includes(row.status) && row.dueDate <= context.today)) add('task', order.technicianId, 'Maintenance due', '/hotel-management/maintenance?mine=1', `${order.number}: ${order.assetName}, ${order.dueDate < context.today ? `overdue since ${order.dueDate}` : 'due today'}`);
  for (const move of moves.filter((row) => ['dispatched', 'in_transit'].includes(row.status) && old(row.dispatchedAt, 48))) for (const userId of await peopleWho(context, 'transfers.receive', move.to.hotelId ?? move.hotelId)) add('transfer', userId, 'Transfers to confirm', '/hotel-management/transfers', `${move.number}: ${move.lines.length} asset(s), sent ${dateKey(move.dispatchedAt as string)}`);
  for (const check of checks.filter((row) => ['open', 'rejected'].includes(row.status) && row.dueDate && row.dueDate <= addDays(context.today, 1))) add('verify', check.assignedToId ?? check.createdById, 'Physical verification due', '/hotel-management/verification', `${check.number}: ${check.scopeName}, by ${check.dueDate}`);
  const messages = [...lists].map(([key, entry]): HotelMessage => ({ userIds: [key.split('|')[1]], type: 'reminder', title: entry.title, body: listed(entry.lines), link: entry.link, severity: 'WARNING', dedupeKey: `remind_${key.replace('|', '_')}_${context.today}` }));
  await sendAll(context, messages);
  return { reminders: messages.length };
};

/* ── summaries ── */

const rupees = (value: number) => `₹${Math.round(value).toLocaleString('en-IN')}`;
async function summary(context: HotelContext, period: { key: string; title: string; from: string; to: string }, email: boolean) {
  const hotels = (await properties(context.organizationId)).filter((hotel) => hotel.active);
  const all = await reportData(context, new Set(hotels.map((hotel) => hotel.id)), null);
  const lines = (ids: Set<string>) => {
    const at = <T extends { hotelId: string }>(rows: T[]) => rows.filter((row) => ids.has(row.hotelId));
    const data = { ...all, hotels: all.hotels.filter((hotel) => ids.has(hotel.id)), assets: at(all.assets), balances: at(all.balances), repairs: at(all.repairs), orders: at(all.orders), contracts: at(all.contracts), transfers: all.transfers.filter((move) => move.hotelIds.some((id) => ids.has(id))), disposals: at(all.disposals) };
    const { cards, alertDays } = figures(data);
    const inside = (iso: string | null) => Boolean(iso && dateKey(iso) >= period.from && dateKey(iso) <= period.to);
    return [
      `Complaints raised: ${data.repairs.filter((repair) => inside(repair.reportedAt)).length}, closed: ${data.repairs.filter((repair) => repair.status === 'closed' && inside(repair.closedAt)).length}`,
      `Open complaints now: ${cards.openComplaints}, of which overdue: ${cards.overdueRepairs}`,
      `Maintenance tasks done: ${data.orders.filter((order) => inside(order.completedAt)).length}, overdue now: ${cards.overdueMaintenance}`,
      `Maintenance expenditure: ${rupees(round2(sum(maintenanceSpend(data, period.from, period.to), (row) => row.amount)))}${cards.monthBudget !== null ? ` (budget this month ${rupees(cards.monthBudget)})` : ''}`,
      `Rooms blocked for maintenance: ${cards.blockedRooms}`,
      `Items low in stock: ${cards.lowStock}`,
      `Ending within ${alertDays} days: ${cards.warranties} warranties, ${cards.amcs} AMCs`,
    ].join('\n');
  };
  const messages: HotelMessage[] = [];
  for (const hotel of hotels) messages.push({ userIds: await managersOf(context, hotel.id), title: `${period.title}: ${hotel.name}`, body: lines(new Set([hotel.id])), link: '/hotel-management', email, hotelId: hotel.id, dedupeKey: `${period.key}_${hotel.id}` });
  if (context.settings.notifications.reportUserIds.length && hotels.length) messages.push({ userIds: context.settings.notifications.reportUserIds, title: `${period.title}: all hotels`, body: lines(new Set(hotels.map((hotel) => hotel.id))), link: '/hotel-management', email, dedupeKey: `${period.key}_all` });
  await sendAll(context, messages);
  return { summaries: messages.length };
}
const dailySummary: Job = async (context) => (context.settings.notifications.dailySummary ? summary(context, { key: `daily_${context.today}`, title: 'Daily maintenance summary', from: context.today, to: context.today }, false) : { summaries: 0 });
const weeklyReport: Job = async (context) => (context.settings.notifications.weeklyReport ? summary(context, { key: `weekly_${addDays(context.today, -1)}`, title: 'Weekly hotel report', from: addDays(context.today, -7), to: addDays(context.today, -1) }, true) : { summaries: 0 });
const monthlyReport: Job = async (context) => {
  if (!context.settings.notifications.monthlyReport) return { summaries: 0 };
  const to = addDays(`${context.today.slice(0, 7)}-01`, -1);
  return summary(context, { key: `monthly_${to.slice(0, 7)}`, title: 'Monthly hotel report', from: `${to.slice(0, 7)}-01`, to }, true);
};

export const HOTEL_JOBS = { escalate, maintenance, alerts, reminders, 'daily-summary': dailySummary, 'weekly-report': weeklyReport, 'monthly-report': monthlyReport } as const satisfies Record<string, Job>;

/** Runs a job for every organisation that has a hotel. One failing does not stop the others. */
export async function runHotelJob(job: keyof typeof HOTEL_JOBS, now: string): Promise<{ organizations: number; failed: number; totals: Record<string, number> }> {
  const organizations = [...new Set((await col('properties').get()).docs.map((doc) => String(doc.data().organizationId)))];
  const totals: Record<string, number> = {};
  let failed = 0;
  for (const organizationId of organizations) {
    try {
      for (const [key, value] of Object.entries(await HOTEL_JOBS[job](await systemContext(organizationId, now)))) totals[key] = (totals[key] ?? 0) + value;
    } catch (error) {
      failed += 1;
      console.error(`[hotel job ${job}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    }
  }
  return { organizations: organizations.length, failed, totals };
}
