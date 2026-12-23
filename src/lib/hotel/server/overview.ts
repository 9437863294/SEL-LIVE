import 'server-only';

/** Reports, the dashboard, global search and saved views: everything that reads across records. */

import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { HotelRuleError, indexLocations, isOpenRepair, isOverdueRepair, locationPath, lowStock } from '../domain';
import { buildReport, budgetFor, defaultPeriod, maintenanceSpend, monthsBetween, reportById, type ReportData } from '../reports';
import { addDays, CONDITIONS, dateKey, daysBetween, GONE_STATUSES, round2, sum } from '../types';
import { hotelsFor, may, needText, stampNew, type Body, type HotelContext } from './context';
import { ledgerBetween } from './stock';
import { approvals, assets, balances, categories, col, contracts, disposals, locations, properties, repairs, roomBlocks, schedules, stockDocuments, stockItems, transfers, vendors, verifications, warrantyClaims, workOrders } from './store';

/** Everything a report may draw on, cut down to the hotels given. */
export async function reportData(context: HotelContext, reach: Set<string>, ledgerFrom: string | null): Promise<ReportData> {
  const org = context.organizationId;
  const at = <T extends { hotelId: string }>(rows: T[]) => rows.filter((row) => reach.has(row.hotelId));
  const [hotels, places, cats, held, items, stock, documents, moves, work, plans, orders, amcs, claims, vendorRows, checks, gone, blocks, directory, ledger] = await Promise.all([
    properties(org), locations(org), categories(org), assets(org), stockItems(org), balances(org), stockDocuments(org), transfers(org), repairs(org), schedules(org), workOrders(org), contracts(org), warrantyClaims(org), vendors(org), verifications(org), disposals(org), roomBlocks(org), userDirectory(), ledgerFrom ? ledgerBetween(context, ledgerFrom, context.today, reach) : [],
  ]);
  return {
    hotels: hotels.filter((hotel) => reach.has(hotel.id)).sort((a, b) => a.name.localeCompare(b.name)), categories: cats, items, vendors: vendorRows, places: places.filter((place) => reach.has(place.hotelId) || place.type === 'store'),
    assets: at(held), balances: at(stock), documents: at(documents), transfers: moves.filter((move) => move.hotelIds.some((id) => reach.has(id))), repairs: at(work), schedules: at(plans), orders: at(orders), contracts: at(amcs), claims: at(claims), verifications: at(checks), disposals: at(gone), roomBlocks: at(blocks), ledger,
    users: new Map([...directory.values()].map((user) => [user.id, user.name])), settings: context.settings, now: context.now, today: context.today,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export async function runReport(context: HotelContext, id: string, query: URLSearchParams) {
  const report = reportById(id);
  if (!report) throw new HotelRuleError('That report was not found.', 404);
  const reach = hotelsFor(context, 'reports.view', query.get('hotelId'));
  const usual = defaultPeriod(report, context.today);
  const from = DAY.test(query.get('from') ?? '') ? (query.get('from') as string) : usual.from;
  const to = DAY.test(query.get('to') ?? '') ? (query.get('to') as string) : usual.to;
  if (from > to) throw new HotelRuleError('The first date is after the last.');
  if (daysBetween(from, to) > 3700) throw new HotelRuleError('Choose at most ten years.');
  const pick = (key: string) => query.get(key) || null;
  const filters = { from, to, buildingId: pick('buildingId'), floorId: pick('floorId'), roomId: pick('roomId'), categoryId: pick('categoryId'), assetId: pick('assetId'), vendorId: pick('vendorId'), technicianId: pick('technicianId'), condition: pick('condition'), status: pick('status') };
  const data = await reportData(context, reach, ['stock-summary', 'stock-ledger'].includes(id) ? from : null);
  return { id, ...buildReport(id, data, filters), from, to, canExport: [...reach].some((hotelId) => may(context, 'reports.export', hotelId)) };
}

/* ── dashboard ── */

export async function dashboard(context: HotelContext, hotelId?: string | null) {
  const reach = hotelsFor(context, 'dashboard.view', hotelId);
  const org = context.organizationId;
  const [data, waiting] = await Promise.all([reportData(context, reach, null), approvals(org)]);
  return { ...figures(data), pendingTransferApprovals: waiting.filter((row) => row.kind === 'transfer' && row.status === 'pending' && reach.has(row.hotelId)).length };
}

/** The dashboard's figures; also what the summaries are written from. */
export function figures(data: ReportData) {
  const { today, now, settings } = data;
  const held = data.assets.filter((asset) => !GONE_STATUSES.includes(asset.status));
  const count = (...statuses: string[]) => sum(held.filter((asset) => statuses.includes(asset.status)), (asset) => asset.quantity);
  const open = data.repairs.filter(isOpenRepair);
  const alertDays = Math.max(30, ...settings.expiryAlertDays.filter((day) => day <= 90));
  const until = addDays(today, alertDays);
  const month = today.slice(0, 7);
  const first = defaultPeriod({ period: 'year' }, today).from;
  const months = monthsBetween(first, today);
  const spend = maintenanceSpend(data, first, today);
  const total = (rows: typeof spend) => round2(sum(rows, (row) => row.amount));
  const thisMonth = spend.filter((row) => row.date.startsWith(month));
  const live = data.repairs.filter((repair) => repair.status !== 'cancelled');
  const low = lowStock(data.items, data.balances);
  const pending = data.transfers.filter((move) => ['requested', 'approved', 'dispatched', 'in_transit', 'received', 'discrepancy'].includes(move.status));
  const budget = data.hotels.map((hotel) => budgetFor(hotel, month)).filter((value): value is number => value !== null);
  const lately = data.repairs.filter((repair) => repair.closedAt && dateKey(repair.closedAt) >= addDays(today, -90) && repair.status === 'closed');
  return {
    alertDays,
    cards: {
      hotels: data.hotels.filter((hotel) => hotel.active).length, assets: sum(held, (asset) => asset.quantity), value: round2(sum(held, (asset) => asset.purchasePrice)), working: count('working'), faulty: count('faulty'), underRepair: count('under_repair'), inStore: count('in_store'), awaitingInstallation: count('awaiting_installation'), awaitingDisposal: count('awaiting_disposal'), missing: count('missing'),
      openComplaints: open.length, overdueRepairs: open.filter((repair) => isOverdueRepair(repair, now)).length,
      upcomingMaintenance: data.orders.filter((order) => ['scheduled', 'in_progress'].includes(order.status) && order.dueDate >= today && order.dueDate <= addDays(today, 7)).length, overdueMaintenance: data.orders.filter((order) => ['scheduled', 'in_progress'].includes(order.status) && order.dueDate < today).length,
      warranties: held.filter((asset) => asset.warrantyExpiry && asset.warrantyExpiry >= today && asset.warrantyExpiry <= until).length, amcs: data.contracts.filter((contract) => contract.active !== false && contract.endDate >= today && contract.endDate <= until).length,
      monthSpend: total(thisMonth), monthBudget: budget.length ? round2(sum(budget, (value) => value)) : null, lowStock: low.length, transfers: pending.length, blockedRooms: data.places.filter((place) => place.type === 'room' && place.blocked && data.hotels.some((hotel) => hotel.id === place.hotelId)).length,
    },
    charts: {
      hotelAssets: data.hotels.map((hotel) => ({ id: hotel.id, name: hotel.name, count: sum(held.filter((asset) => asset.hotelId === hotel.id), (asset) => asset.quantity) })).filter((row) => row.count).sort((a, b) => b.count - a.count),
      categoryValue: data.categories.map((category) => ({ id: category.id, name: category.name, value: round2(sum(held.filter((asset) => asset.categoryId === category.id), (asset) => asset.purchasePrice)) })).filter((row) => row.value).sort((a, b) => b.value - a.value),
      expenditure: months.map((key) => { const rows = spend.filter((row) => row.date.startsWith(key)); return { month: key, repair: total(rows.filter((row) => row.kind === 'repair')), maintenance: total(rows.filter((row) => row.kind === 'maintenance')), amc: total(rows.filter((row) => row.kind === 'amc')) }; }),
      frequency: months.map((key) => ({ month: key, reported: live.filter((repair) => dateKey(repair.reportedAt).startsWith(key)).length, closed: live.filter((repair) => repair.closedAt && dateKey(repair.closedAt).startsWith(key)).length })),
      condition: CONDITIONS.map((condition) => ({ condition, count: sum(held.filter((asset) => asset.condition === condition), (asset) => asset.quantity) })),
      performance: data.hotels.map((hotel) => {
        const done = lately.filter((repair) => repair.hotelId === hotel.id);
        const own = open.filter((repair) => repair.hotelId === hotel.id);
        return { id: hotel.id, name: hotel.name, onTime: done.length ? Math.round((done.filter((repair) => repair.completedAt && repair.completedAt <= repair.targetAt).length / done.length) * 100) : null, closed: done.length, open: own.length, overdue: own.filter((repair) => isOverdueRepair(repair, now)).length };
      }).filter((row) => row.closed || row.open),
      mostRepaired: held.filter((asset) => asset.repairCount > 0).sort((a, b) => b.repairCount - a.repairCount || b.repairCost - a.repairCost).slice(0, 8).map((asset) => ({ id: asset.id, name: `${asset.code} ${asset.name}`, count: asset.repairCount, cost: asset.repairCost })),
      repairVsReplacement: held.filter((asset) => asset.repairCost > 0 && asset.purchasePrice).sort((a, b) => b.repairCost / (b.purchasePrice ?? 1) - a.repairCost / (a.purchasePrice ?? 1)).slice(0, 8).map((asset) => ({ id: asset.id, name: `${asset.code} ${asset.name}`, repair: asset.repairCost, replacement: data.disposals.find((row) => row.assetId === asset.id && row.replacementCost)?.replacementCost ?? (asset.purchasePrice as number) })),
    },
  };
}

/* ── search ── */

export async function search(context: HotelContext, raw: string) {
  const query = raw.trim().toLowerCase();
  if (query.length < 2) return { assets: [], repairs: [] };
  const [held, work, places, hotels] = await Promise.all([assets(context.organizationId), repairs(context.organizationId), locations(context.organizationId), properties(context.organizationId)]);
  const index = indexLocations(places);
  const hotelName = (id: string) => hotels.find((hotel) => hotel.id === id)?.name ?? '';
  const has = (...values: unknown[]) => values.some((value) => value && String(value).toLowerCase().includes(query));
  return {
    assets: held.filter((asset) => may(context, 'assets.view', asset.hotelId) && has(asset.code, asset.name, asset.serialNumber, asset.brand, asset.model, asset.legacyCode)).sort((a, b) => Number(b.code.toLowerCase().includes(query)) - Number(a.code.toLowerCase().includes(query))).slice(0, 12).map((asset) => ({ id: asset.id, code: asset.code, name: asset.name, serialNumber: asset.serialNumber, status: asset.status, hotel: hotelName(asset.hotelId), location: locationPath(asset.locationId, index) })),
    repairs: work.filter((repair) => (may(context, 'repairs.view', repair.hotelId) || repair.assignedToId === context.userId) && has(repair.number, repair.equipmentName, repair.assetCode)).sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)).slice(0, 6).map((repair) => ({ id: repair.id, number: repair.number, name: repair.equipmentName, status: repair.status, hotel: hotelName(repair.hotelId) })),
  };
}

/* ── saved filters: each person's own ── */

export async function savedViews(context: HotelContext) {
  const snapshot = await col('savedViews').where('createdById', '==', context.userId).get();
  return { rows: snapshot.docs.map((doc) => ({ id: doc.id, organizationId: doc.data().organizationId as string, page: String(doc.data().page), name: String(doc.data().name), query: String(doc.data().query) })).filter((row) => row.organizationId === context.organizationId).sort((a, b) => a.name.localeCompare(b.name)) };
}
export async function saveView(context: HotelContext, body: Body) {
  const page = needText(body, 'page', 'The page', 60);
  const name = needText(body, 'name', 'A name', 60);
  const query = String(body.query ?? '').slice(0, 2000);
  const { rows } = await savedViews(context);
  if (rows.length >= 100) throw new HotelRuleError('You have 100 saved filters. Remove one first.');
  const same = rows.find((row) => row.page === page && row.name.toLowerCase() === name.toLowerCase());
  const ref = same ? col('savedViews').doc(same.id) : col('savedViews').doc();
  await ref.set({ ...stampNew(context), page, name, query });
  return { id: ref.id };
}
export async function removeView(context: HotelContext, id: string) {
  const ref = col('savedViews').doc(id);
  if ((await ref.get()).data()?.createdById !== context.userId) throw new HotelRuleError('That saved filter was not found.', 404);
  await ref.delete();
  return { ok: true };
}

/** What was sent, to whom, and whether it arrived — for the Settings screen. */
export async function notificationLog(context: HotelContext) {
  const from = new Date(Date.parse(context.now) - 30 * 86_400_000).toISOString();
  const snapshot = await col('notificationLog').where('at', '>=', from).get();
  return { rows: snapshot.docs.map((doc) => { const data = doc.data(); return { id: doc.id, organizationId: data.organizationId as string, at: String(data.at), title: String(data.title), body: String(data.body), hotelId: (data.hotelId as string) ?? null, people: (data.userIds as string[]).length, reached: Number(data.reached), emailed: Number(data.emailed), error: (data.error as string) ?? null }; }).filter((row) => row.organizationId === context.organizationId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 500) };
}
