/**
 * The 26 reports, as plain functions over loaded records. Each returns columns and rows; the page,
 * the Excel file and the PDF are all drawn from the same answer. No I/O — tests/hotel-domain.test.mjs.
 */

import { bookValue, coverageOf, indexLocations, isOpenRepair, isOverdueRepair, isWithin, locationPath, lowStock, openQuantity, partOf, replacementReasons, vendorPerformance, type LocationIndex } from './domain';
import type { HotelSettings } from './settings';
import {
  addDays, ASSET_STATUS_LABEL, dateKey, daysBetween, GONE_STATUSES, MOVEMENT_LABEL, REPAIR_STATUS_LABEL, round2, round3, sum, VERIFY_LABEL,
  type AmcContract, type AssetCategory, type AssetTransfer, type DisposalRequest, type HotelAsset, type HotelLocation, type HotelProperty, type HotelRepair, type HotelVendor, type LedgerEntry, type MaintenanceSchedule, type RoomBlock, type StockBalance, type StockDocument, type StockItem, type VerificationSession, type WarrantyClaim, type WorkOrder,
} from './types';

export type ReportFilter = 'dates' | 'building' | 'floor' | 'room' | 'category' | 'asset' | 'vendor' | 'technician' | 'condition' | 'status';
export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'percent';
export interface ReportColumn { key: string; label: string; type: ColumnType; total?: boolean }
export type ReportRow = Record<string, string | number | null> & { _href?: string };
export interface ReportResult { columns: ReportColumn[]; rows: ReportRow[] }
export interface ReportFilters { from: string; to: string; buildingId?: string | null; floorId?: string | null; roomId?: string | null; categoryId?: string | null; assetId?: string | null; vendorId?: string | null; technicianId?: string | null; condition?: string | null; status?: string | null }

export interface ReportData {
  hotels: HotelProperty[]; places: HotelLocation[]; categories: AssetCategory[]; assets: HotelAsset[]; items: StockItem[]; balances: StockBalance[]; documents: StockDocument[];
  /** From the report's first day up to now: closing balances are worked back from today's. */
  ledger: LedgerEntry[];
  transfers: AssetTransfer[]; repairs: HotelRepair[]; schedules: MaintenanceSchedule[]; orders: WorkOrder[]; contracts: AmcContract[]; claims: WarrantyClaim[]; vendors: HotelVendor[]; verifications: VerificationSession[]; disposals: DisposalRequest[]; roomBlocks: RoomBlock[];
  users: Map<string, string>;
  settings: HotelSettings;
  now: string;
  today: string;
}

const text = (key: string, label: string): ReportColumn => ({ key, label, type: 'text' });
const num = (key: string, label: string, total = false): ReportColumn => ({ key, label, type: 'number', total });
const money = (key: string, label: string, total = true): ReportColumn => ({ key, label, type: 'money', total });
const date = (key: string, label: string): ReportColumn => ({ key, label, type: 'date' });
const percent = (key: string, label: string): ReportColumn => ({ key, label, type: 'percent' });

const hoursBetween = (from: string | null, to: string | null) => (from && to ? Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000) : null);
const average = (values: (number | null)[]) => {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? Math.round((sum(known, (value) => value) / known.length) * 10) / 10 : null;
};
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const day = (iso: string | null | undefined) => (iso ? (iso.length > 10 ? dateKey(iso) : iso) : null);
const within = (value: string | null | undefined, filters: Pick<ReportFilters, 'from' | 'to'>) => {
  const at = day(value);
  return at !== null && at >= filters.from && at <= filters.to;
};

/* ── what maintenance costs ── */

export interface Spend { date: string; hotelId: string; kind: 'repair' | 'maintenance' | 'amc'; amount: number }
export const monthsBetween = (from: string, to: string): string[] => {
  const months: string[] = [];
  let [year, month] = from.split('-').map(Number);
  for (let guard = 0; guard < 600; guard += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > to.slice(0, 7)) break;
    months.push(key);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return months;
};
const monthEnd = (month: string) => { const [year, number] = month.split('-').map(Number); return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10); };

/**
 * Every rupee of maintenance between two days: a repair on the day it was closed, a maintenance task
 * on the day it was done, and an AMC spread evenly over the days it covers.
 */
export function maintenanceSpend(data: Pick<ReportData, 'repairs' | 'orders' | 'contracts'>, from: string, to: string): Spend[] {
  const spend: Spend[] = [];
  for (const repair of data.repairs) if ((repair.status === 'closed' || repair.status === 'beyond_repair') && repair.totalCost && within(repair.closedAt, { from, to })) spend.push({ date: day(repair.closedAt) as string, hotelId: repair.hotelId, kind: 'repair', amount: repair.totalCost });
  for (const order of data.orders) if (order.cost && order.completedAt && ['completed', 'verified'].includes(order.status) && within(order.completedAt, { from, to })) spend.push({ date: day(order.completedAt) as string, hotelId: order.hotelId, kind: 'maintenance', amount: order.cost });
  for (const contract of data.contracts) {
    for (const period of [{ startDate: contract.startDate, endDate: contract.endDate, value: contract.value }, ...contract.renewals]) {
      const days = daysBetween(period.startDate, period.endDate) + 1;
      if (!period.value || days <= 0) continue;
      for (const month of monthsBetween(period.startDate > from ? period.startDate : from, period.endDate < to ? period.endDate : to)) {
        const first = [period.startDate, from, `${month}-01`].sort()[2];
        const last = [period.endDate, to, monthEnd(month)].sort()[0];
        const covered = daysBetween(first, last) + 1;
        if (covered > 0) spend.push({ date: last, hotelId: contract.hotelId, kind: 'amc', amount: round2((period.value * covered) / days) });
      }
    }
  }
  return spend;
}
export const budgetFor = (hotel: Pick<HotelProperty, 'budgets' | 'monthlyBudget'>, month: string): number | null => hotel.budgets?.[month] ?? hotel.monthlyBudget ?? null;

/* ── shared lookups ── */

class Lookup {
  readonly index: LocationIndex;
  private readonly hotels: Map<string, HotelProperty>;
  private readonly cats: Map<string, AssetCategory>;
  private readonly vendorNames: Map<string, string>;
  private readonly assetById: Map<string, HotelAsset>;
  private readonly itemById: Map<string, StockItem>;
  readonly data: ReportData;
  readonly filters: ReportFilters;
  constructor(data: ReportData, filters: ReportFilters) {
    this.data = data;
    this.filters = filters;
    this.index = indexLocations(data.places);
    this.hotels = new Map(data.hotels.map((row) => [row.id, row]));
    this.cats = new Map(data.categories.map((row) => [row.id, row]));
    this.vendorNames = new Map(data.vendors.map((row) => [row.id, row.name]));
    this.assetById = new Map(data.assets.map((row) => [row.id, row]));
    this.itemById = new Map(data.items.map((row) => [row.id, row]));
  }
  hotel(id: string | null | undefined) { return (id && this.hotels.get(id)?.name) || ''; }
  category(id: string | null | undefined) { return (id && this.cats.get(id)?.name) || ''; }
  categoryOf(id: string) { return this.cats.get(id); }
  vendor(id: string | null | undefined) { return (id && this.vendorNames.get(id)) || ''; }
  asset(id: string | null | undefined) { return id ? this.assetById.get(id) : undefined; }
  item(id: string) { return this.itemById.get(id); }
  user(id: string | null | undefined) { return (id && this.data.users.get(id)) || ''; }
  place(id: string | null | undefined) { return locationPath(id, this.index); }
  part(id: string | null | undefined, type: HotelLocation['type']) { return partOf(id, type, this.index)?.name ?? ''; }
  at(locationId: string | null | undefined) {
    const wanted = this.filters.roomId || this.filters.floorId || this.filters.buildingId;
    return !wanted || isWithin(locationId, wanted, this.index);
  }
  assetMatches(asset: HotelAsset) {
    const { categoryId, assetId, vendorId, condition, status } = this.filters;
    return this.at(asset.locationId) && (!categoryId || asset.categoryId === categoryId) && (!assetId || asset.id === assetId) && (!vendorId || asset.vendorId === vendorId) && (!condition || asset.condition === condition) && (!status || asset.status === status);
  }
  repairMatches(repair: HotelRepair) {
    const { categoryId, assetId, vendorId, technicianId, status } = this.filters;
    return this.at(repair.locationId) && (!categoryId || repair.categoryId === categoryId) && (!assetId || repair.assetId === assetId) && (!vendorId || repair.vendorId === vendorId) && (!technicianId || repair.assignedToId === technicianId) && (!status || repair.status === status);
  }
}

type Build = (look: Lookup) => ReportResult;
const held = (asset: HotelAsset) => !GONE_STATUSES.includes(asset.status);
const assetHref = (id: string | null | undefined) => (id ? `/hotel-management/assets/${id}` : undefined);
const repairHref = (id: string) => `/hotel-management/repairs/${id}`;
const row = (values: Record<string, string | number | null | undefined>, href?: string): ReportRow => ({ ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value ?? null])), ...(href ? { _href: href } : {}) }) as ReportRow;

/* ── registers ── */

const registerColumns = [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), text('subcategory', 'Subcategory'), text('building', 'Building'), text('floor', 'Floor'), text('place', 'Room or location'), text('brand', 'Brand'), text('model', 'Model'), text('serial', 'Serial number'), num('quantity', 'Quantity', true), text('condition', 'Condition'), text('status', 'Status'), date('purchased', 'Purchased'), money('price', 'Purchase price'), text('vendor', 'Supplier'), text('invoice', 'Invoice no.'), date('installed', 'Installed'), date('warranty', 'Warranty until'), text('responsible', 'Responsible')];
const registerRow = (look: Lookup, asset: HotelAsset) => row({
  hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, category: look.category(asset.categoryId), subcategory: asset.subcategory, building: look.part(asset.locationId, 'building'), floor: look.part(asset.locationId, 'floor'), place: look.index.get(asset.locationId ?? '')?.name, brand: asset.brand, model: asset.model, serial: asset.serialNumber, quantity: asset.quantity, condition: asset.condition, status: ASSET_STATUS_LABEL[asset.status], purchased: asset.purchaseDate, price: asset.purchasePrice, vendor: look.vendor(asset.vendorId), invoice: asset.invoiceNumber, installed: asset.installationDate, warranty: asset.warrantyExpiry, responsible: look.user(asset.responsibleUserId),
}, assetHref(asset.id));
const byCode = (a: ReportRow, b: ReportRow) => String(a.hotel).localeCompare(String(b.hotel)) || String(a.code).localeCompare(String(b.code));

const consolidated: Build = (look) => ({ columns: registerColumns, rows: look.data.assets.filter((asset) => (look.filters.status ? true : held(asset)) && look.assetMatches(asset)).map((asset) => registerRow(look, asset)).sort(byCode) });

const hotelWise: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('category', 'Category'), num('assets', 'Assets', true), num('working', 'Working', true), num('faulty', 'Faulty', true), num('repair', 'Under repair', true), num('store', 'In store', true), num('missing', 'Missing', true), money('value', 'Purchase value'), money('repairCost', 'Repair cost')],
  rows: look.data.hotels.flatMap((hotel) => {
    const own = look.data.assets.filter((asset) => asset.hotelId === hotel.id && held(asset) && look.assetMatches(asset));
    return [...new Set(own.map((asset) => asset.categoryId))].map((categoryId) => {
      const rows = own.filter((asset) => asset.categoryId === categoryId);
      const count = (status: string) => sum(rows.filter((asset) => asset.status === status), (asset) => asset.quantity);
      return row({ hotel: hotel.name, category: look.category(categoryId), assets: sum(rows, (asset) => asset.quantity), working: count('working'), faulty: count('faulty'), repair: count('under_repair'), store: count('in_store'), missing: count('missing'), value: round2(sum(rows, (asset) => asset.purchasePrice)), repairCost: round2(sum(rows, (asset) => asset.repairCost)) }, `/hotel-management/assets?category=${categoryId}&hotel=${hotel.id}`);
    }).sort((a, b) => String(a.category).localeCompare(String(b.category)));
  }),
});

const roomWise: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('building', 'Building'), text('floor', 'Floor'), text('room', 'Room'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), num('quantity', 'Quantity', true), text('serial', 'Serial number'), text('condition', 'Condition'), text('status', 'Status'), money('price', 'Purchase price')],
  rows: look.data.assets.filter((asset) => held(asset) && partOf(asset.locationId, 'room', look.index) && look.assetMatches(asset)).map((asset) => row({ hotel: look.hotel(asset.hotelId), building: look.part(asset.locationId, 'building'), floor: look.part(asset.locationId, 'floor'), room: look.part(asset.locationId, 'room'), code: asset.code, name: asset.name, category: look.category(asset.categoryId), quantity: asset.quantity, serial: asset.serialNumber, condition: asset.condition, status: ASSET_STATUS_LABEL[asset.status], price: asset.purchasePrice }, assetHref(asset.id)))
    .sort((a, b) => String(a.hotel).localeCompare(String(b.hotel)) || String(a.building).localeCompare(String(b.building), undefined, { numeric: true }) || String(a.floor).localeCompare(String(b.floor), undefined, { numeric: true }) || String(a.room).localeCompare(String(b.room), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name))),
});

/** AC and furniture: the register with the category's own fields as columns. */
const categoryRegister = (codes: string[]): Build => (look) => {
  const cats = look.data.categories.filter((category) => codes.includes(category.code));
  const fields = cats.flatMap((category) => category.customFields).filter((field, index, all) => all.findIndex((entry) => entry.key === field.key) === index);
  const rows = look.data.assets.filter((asset) => held(asset) && cats.some((category) => category.id === asset.categoryId) && look.assetMatches(asset));
  return {
    columns: [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('place', 'Location'), text('brand', 'Brand'), text('model', 'Model'), text('serial', 'Serial number'), ...fields.map((field) => (field.type === 'number' ? num(`c_${field.key}`, field.label) : field.type === 'date' ? date(`c_${field.key}`, field.label) : text(`c_${field.key}`, field.label))), text('condition', 'Condition'), text('status', 'Status'), date('installed', 'Installed'), date('warranty', 'Warranty until'), date('lastService', 'Last service'), date('nextService', 'Next service'), num('repairs', 'Repairs', true), money('repairCost', 'Repair cost'), money('price', 'Purchase price')],
    rows: rows.map((asset) => row({ hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, place: look.place(asset.locationId), brand: asset.brand, model: asset.model, serial: asset.serialNumber, ...Object.fromEntries(fields.map((field) => { const value = asset.custom?.[field.key]; return [`c_${field.key}`, typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value]; })), condition: asset.condition, status: ASSET_STATUS_LABEL[asset.status], installed: asset.installationDate, warranty: asset.warrantyExpiry, lastService: asset.lastServiceDate, nextService: asset.nextServiceDate, repairs: asset.repairCount, repairCost: asset.repairCost, price: asset.purchasePrice }, assetHref(asset.id))).sort(byCode),
  };
};

const condition: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), text('place', 'Location'), text('condition', 'Condition'), text('status', 'Status'), num('age', 'Age (years)'), num('repairs', 'Repairs', true), date('lastService', 'Last service'), date('verified', 'Last verified')],
  rows: look.data.assets.filter((asset) => held(asset) && look.assetMatches(asset)).map((asset) => row({ hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, category: look.category(asset.categoryId), place: look.place(asset.locationId), condition: asset.condition, status: ASSET_STATUS_LABEL[asset.status], age: asset.purchaseDate ? Math.round((daysBetween(asset.purchaseDate, look.data.today) / 365) * 10) / 10 : null, repairs: asset.repairCount, lastService: asset.lastServiceDate, verified: day(asset.lastVerifiedAt) }, assetHref(asset.id))).sort((a, b) => ['Unusable', 'Damaged', 'Poor', 'Fair', 'Good', 'New'].indexOf(String(a.condition)) - ['Unusable', 'Damaged', 'Poor', 'Fair', 'Good', 'New'].indexOf(String(b.condition)) || byCode(a, b)),
});

/* ── stock ── */

/** One line per item and store for the period, worked back from today's balance through the ledger. */
export function stockPeriod(balances: readonly StockBalance[], ledger: readonly LedgerEntry[], from: string, to: string) {
  const byKey = new Map<string, LedgerEntry[]>();
  for (const entry of ledger) {
    const key = `${entry.storeId}__${entry.itemId}`;
    byKey.set(key, [...(byKey.get(key) ?? []), entry]);
  }
  return balances.map((balance) => {
    const entries = byKey.get(`${balance.storeId}__${balance.itemId}`) ?? [];
    const later = entries.filter((entry) => dateKey(entry.at) > to);
    const inside = entries.filter((entry) => dateKey(entry.at) >= from && dateKey(entry.at) <= to);
    const total = (...types: string[]) => round3(sum(inside.filter((entry) => types.includes(entry.type)), (entry) => entry.quantity));
    const closing = round3(balance.onHand - sum(later, (entry) => entry.quantity));
    const opening = round3(closing - sum(inside, (entry) => entry.quantity) + total('opening'));
    return { balance, opening, received: total('receipt'), issued: -total('issue') || 0, returned: total('return'), transferIn: total('transfer_in'), transferOut: -total('transfer_out') || 0, damaged: -total('damage') || 0, adjusted: total('adjust_in', 'adjust_out'), closing };
  });
}
const storeAt = (look: Lookup, storeId: string) => look.index.get(storeId)?.name ?? 'Store';

const stockSummary: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('store', 'Store'), text('code', 'Item code'), text('item', 'Item'), text('group', 'Group'), text('unit', 'Unit'), num('opening', 'Opening'), num('received', 'Received'), num('issued', 'Issued'), num('returned', 'Returned'), num('in', 'Transfer in'), num('out', 'Transfer out'), num('damaged', 'Damaged'), num('adjusted', 'Adjusted'), num('closing', 'Closing'), num('reserved', 'Reserved now'), num('available', 'Available now'), money('value', 'Value now')],
  rows: stockPeriod(look.data.balances, look.data.ledger, look.filters.from, look.filters.to).flatMap((line) => {
    const item = look.item(line.balance.itemId);
    return item ? [row({ hotel: look.hotel(line.balance.hotelId), store: storeAt(look, line.balance.storeId), code: item.code, item: item.name, group: item.group, unit: item.unit, opening: line.opening, received: line.received, issued: line.issued, returned: line.returned, in: line.transferIn, out: line.transferOut, damaged: line.damaged, adjusted: line.adjusted, closing: line.closing, reserved: line.balance.reserved, available: line.balance.available, value: line.balance.value }, `/hotel-management/inventory/ledger?itemId=${item.id}`)] : [];
  }).sort((a, b) => String(a.hotel).localeCompare(String(b.hotel)) || String(a.item).localeCompare(String(b.item))),
});

const stockLedger: Build = (look) => ({
  columns: [date('date', 'Date'), text('hotel', 'Hotel'), text('store', 'Store'), text('item', 'Item'), text('movement', 'Movement'), text('document', 'Document'), num('in', 'In'), num('out', 'Out'), text('unit', 'Unit'), money('rate', 'Rate', false), money('value', 'Value', false), num('balance', 'Balance after'), text('by', 'By'), text('note', 'Note')],
  rows: look.data.ledger.filter((entry) => within(entry.at, look.filters) && entry.quantity !== 0).map((entry) => row({ date: day(entry.at), hotel: look.hotel(entry.hotelId), store: storeAt(look, entry.storeId), item: look.item(entry.itemId)?.name, movement: `${MOVEMENT_LABEL[entry.type]}${entry.reversalOf ? ' (reversed)' : ''}`, document: entry.documentNo, in: entry.quantity > 0 ? entry.quantity : null, out: entry.quantity < 0 ? -entry.quantity : null, unit: look.item(entry.itemId)?.unit, rate: entry.rate, value: entry.value, balance: entry.balanceAfter, by: entry.byName, note: entry.note })),
});

const lowStockReport: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('code', 'Item code'), text('item', 'Item'), text('group', 'Group'), text('unit', 'Unit'), num('available', 'Available'), num('minimum', 'Minimum level'), num('reorder', 'Reorder level'), num('onOrder', 'On order'), text('state', 'State'), text('supplier', 'Preferred supplier')],
  rows: lowStock(look.data.items, look.data.balances).map((entry) => {
    const item = look.item(entry.itemId)!;
    const onOrder = sum(look.data.documents.filter((document) => document.type === 'purchase_requisition' && document.hotelId === entry.hotelId && ['requested', 'approved', 'ordered', 'partially_received'].includes(document.status)), (document) => sum(document.lines.filter((line) => line.itemId === entry.itemId), openQuantity));
    return row({ hotel: look.hotel(entry.hotelId), code: item.code, item: item.name, group: item.group, unit: item.unit, available: entry.available, minimum: item.minimumLevel, reorder: item.reorderLevel, onOrder, state: entry.level === 'out' ? 'Out of stock' : entry.level === 'minimum' ? 'Below minimum' : 'Reorder', supplier: look.vendor(item.preferredVendorId) }, '/hotel-management/inventory?low=1');
  }).sort((a, b) => ['Out of stock', 'Below minimum', 'Reorder'].indexOf(String(a.state)) - ['Out of stock', 'Below minimum', 'Reorder'].indexOf(String(b.state)) || String(a.item).localeCompare(String(b.item))),
});

export const isDeadStock = (balance: Pick<StockBalance, 'onHand' | 'lastIssueAt' | 'lastMovementAt'>, today: string, days: number) => balance.onHand > 0 && daysBetween(dateKey(balance.lastIssueAt ?? balance.lastMovementAt), today) >= days;
const deadStock: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('store', 'Store'), text('code', 'Item code'), text('item', 'Item'), text('group', 'Group'), num('onHand', 'On hand'), text('unit', 'Unit'), money('value', 'Value'), date('lastIssue', 'Last issued'), date('lastMovement', 'Last movement'), num('idle', 'Days idle')],
  rows: look.data.balances.filter((balance) => isDeadStock(balance, look.data.today, look.data.settings.deadStockDays)).map((balance) => {
    const item = look.item(balance.itemId);
    return row({ hotel: look.hotel(balance.hotelId), store: storeAt(look, balance.storeId), code: item?.code, item: item?.name, group: item?.group, onHand: balance.onHand, unit: item?.unit, value: balance.value, lastIssue: day(balance.lastIssueAt), lastMovement: day(balance.lastMovementAt), idle: daysBetween(dateKey(balance.lastIssueAt ?? balance.lastMovementAt), look.data.today) });
  }).sort((a, b) => Number(b.value) - Number(a.value)),
});

/* ── movement and repair ── */

const transferReport: Build = (look) => ({
  columns: [text('number', 'Transfer no.'), date('date', 'Requested'), text('asset', 'Asset'), num('quantity', 'Quantity', true), text('from', 'From'), text('to', 'To'), text('reason', 'Reason'), text('status', 'Status'), text('requested', 'Requested by'), text('dispatched', 'Dispatched by'), date('dispatchedOn', 'Dispatched'), text('received', 'Received by'), date('receivedOn', 'Received'), text('before', 'Condition before'), text('after', 'Condition after')],
  rows: look.data.transfers.filter((transfer) => within(transfer.createdAt, look.filters) && (!look.filters.status || transfer.status === look.filters.status) && (!look.filters.vendorId || transfer.to.vendorId === look.filters.vendorId || transfer.from.vendorId === look.filters.vendorId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((transfer) => transfer.lines.filter((line) => (!look.filters.assetId || line.assetId === look.filters.assetId) && (!look.filters.categoryId || look.asset(line.assetId)?.categoryId === look.filters.categoryId)).map((line) => row({
    number: transfer.number, date: day(transfer.createdAt), asset: `${line.code} ${line.name}`, quantity: line.quantity, from: transfer.from.kind === 'vendor' ? look.vendor(transfer.from.vendorId) : [look.hotel(transfer.from.hotelId), look.place(line.fromLocationId)].filter(Boolean).join(' › '), to: transfer.to.kind === 'vendor' ? look.vendor(transfer.to.vendorId) : [look.hotel(transfer.to.hotelId), look.place(transfer.to.locationId)].filter(Boolean).join(' › '), reason: transfer.reason, status: transfer.status.replaceAll('_', ' '), requested: transfer.createdByName, dispatched: transfer.dispatchedByName, dispatchedOn: day(transfer.dispatchedAt), received: transfer.receivedByName, receivedOn: day(transfer.receivedAt), before: line.conditionBefore, after: line.conditionAfter,
  }, `/hotel-management/transfers?id=${transfer.id}`))),
});

const repairColumns = [text('number', 'Complaint no.'), date('date', 'Reported'), text('hotel', 'Hotel'), text('place', 'Location'), text('asset', 'Asset code'), text('equipment', 'Equipment'), text('category', 'Category'), text('problem', 'Problem'), text('cause', 'Cause'), text('priority', 'Priority'), text('technician', 'Technician'), text('vendor', 'Vendor'), money('labour', 'Labour'), money('parts', 'Parts'), money('transport', 'Transport'), money('other', 'Other'), money('tax', 'Tax'), money('total', 'Total'), date('completed', 'Completed'), num('downtime', 'Downtime (hours)', true), text('warranty', 'Warranty'), text('status', 'Status')];
const repairRow = (look: Lookup, repair: HotelRepair) => row({ number: repair.number, date: day(repair.reportedAt), hotel: look.hotel(repair.hotelId), place: look.place(repair.locationId), asset: repair.assetCode, equipment: repair.equipmentName, category: look.category(repair.categoryId), problem: repair.problem, cause: repair.rootCause, priority: repair.priority, technician: repair.assignedToName, vendor: look.vendor(repair.external ? repair.vendorId : null), labour: repair.costs.labour, parts: repair.partsCost, transport: repair.costs.transport, other: repair.costs.other, tax: repair.costs.tax, total: repair.totalCost, completed: day(repair.completedAt), downtime: Math.round(repair.downtimeMinutes / 6) / 10, warranty: repair.coverage.warranty ? 'Warranty' : repair.coverage.amc ? 'AMC' : 'None', status: REPAIR_STATUS_LABEL[repair.status] }, repairHref(repair.id));
const completeRepair: Build = (look) => ({ columns: repairColumns, rows: look.data.repairs.filter((repair) => within(repair.reportedAt, look.filters) && look.repairMatches(repair)).sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)).map((repair) => repairRow(look, repair)) });
const assetRepairs: Build = (look) => ({
  columns: [text('asset', 'Asset code'), text('equipment', 'Equipment'), ...repairColumns.filter((column) => !['asset', 'equipment'].includes(column.key))],
  rows: look.data.repairs.filter((repair) => repair.assetId && within(repair.reportedAt, look.filters) && look.repairMatches(repair)).sort((a, b) => String(a.assetCode).localeCompare(String(b.assetCode)) || a.reportedAt.localeCompare(b.reportedAt)).map((repair) => repairRow(look, repair)),
});

const spendRow = (rows: readonly Spend[]) => {
  const kind = (wanted: Spend['kind']) => round2(sum(rows.filter((entry) => entry.kind === wanted), (entry) => entry.amount));
  return { repairs: kind('repair'), maintenance: kind('maintenance'), amc: kind('amc'), total: round2(sum(rows, (entry) => entry.amount)) };
};
const spendColumns = [money('repairs', 'Repairs'), money('maintenance', 'Preventive maintenance'), money('amc', 'AMC (spread over its period)'), money('total', 'Total')];
const hotelSpend: Build = (look) => {
  const spend = maintenanceSpend(look.data, look.filters.from, look.filters.to);
  return { columns: [text('hotel', 'Hotel'), num('jobs', 'Repairs closed', true), ...spendColumns], rows: look.data.hotels.map((hotel) => row({ hotel: hotel.name, jobs: look.data.repairs.filter((repair) => repair.hotelId === hotel.id && repair.status === 'closed' && within(repair.closedAt, look.filters)).length, ...spendRow(spend.filter((entry) => entry.hotelId === hotel.id)) }, `/hotel-management/repairs?hotel=${hotel.id}`)).sort((a, b) => Number(b.total) - Number(a.total)) };
};
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthlySpend: Build = (look) => {
  const spend = maintenanceSpend(look.data, look.filters.from, look.filters.to);
  return { columns: [text('month', 'Month'), ...spendColumns], rows: monthsBetween(look.filters.from, look.filters.to).map((month) => row({ month: monthLabel(month), ...spendRow(spend.filter((entry) => entry.date.startsWith(month))) })) };
};

const technicians: Build = (look) => {
  const jobs = look.data.repairs.filter((repair) => repair.assignedToId && within(repair.assignedAt ?? repair.reportedAt, look.filters) && look.repairMatches(repair));
  const orders = look.data.orders.filter((order) => order.technicianId && within(order.dueDate, look.filters) && (!look.filters.technicianId || order.technicianId === look.filters.technicianId));
  return {
    columns: [text('technician', 'Technician'), num('assigned', 'Repairs assigned', true), num('closed', 'Closed', true), num('open', 'Open', true), num('overdue', 'Overdue', true), num('response', 'Average response (hours)'), num('completion', 'Average completion (hours)'), percent('onTime', 'On time'), num('reopened', 'Reopened', true), num('tasks', 'Maintenance tasks', true), num('tasksDone', 'Tasks done', true), money('cost', 'Repair cost')],
    rows: [...new Set([...jobs.map((repair) => repair.assignedToId as string), ...orders.map((order) => order.technicianId as string)])].map((id) => {
      const own = jobs.filter((repair) => repair.assignedToId === id);
      const done = own.filter((repair) => repair.status === 'closed');
      const tasks = orders.filter((order) => order.technicianId === id);
      return row({ technician: look.user(id) || own[0]?.assignedToName || tasks[0]?.technicianName, assigned: own.length, closed: done.length, open: own.filter(isOpenRepair).length, overdue: own.filter((repair) => isOverdueRepair(repair, look.data.now)).length, response: average(own.map((repair) => hoursBetween(repair.assignedAt, repair.respondedAt))), completion: average(done.map((repair) => hoursBetween(repair.assignedAt, repair.completedAt))), onTime: share(done.filter((repair) => repair.completedAt && repair.completedAt <= repair.targetAt).length, done.length), reopened: sum(own, (repair) => repair.reopenCount), tasks: tasks.length, tasksDone: tasks.filter((order) => ['completed', 'verified'].includes(order.status)).length, cost: round2(sum(done, (repair) => repair.totalCost)) }, `/hotel-management/repairs?technician=${id}`);
    }).sort((a, b) => Number(b.assigned) - Number(a.assigned)),
  };
};

const vendorReport: Build = (look) => {
  const jobs = look.data.repairs.filter((repair) => repair.external && repair.vendorId && within(repair.reportedAt, look.filters) && look.repairMatches(repair));
  return {
    columns: [text('vendor', 'Vendor'), num('jobs', 'Jobs', true), num('completed', 'Completed', true), num('response', 'Response (hours)'), num('completion', 'Completion (hours)'), percent('onTime', 'On time'), money('average', 'Average repair cost', false), money('total', 'Total cost'), num('repeat', 'Repeat complaints', true), num('quality', 'Service quality (of 5)')],
    rows: [...new Set(jobs.map((repair) => repair.vendorId as string))].map((id) => {
      const figures = vendorPerformance(jobs.filter((repair) => repair.vendorId === id));
      return row({ vendor: look.vendor(id), jobs: figures.jobs, completed: figures.completed, response: figures.responseHours, completion: figures.completionHours, onTime: figures.onTimePercent, average: figures.averageCost, total: figures.totalCost, repeat: figures.repeatComplaints, quality: figures.quality }, `/hotel-management/vendors?id=${id}`);
    }).sort((a, b) => Number(b.jobs) - Number(a.jobs)),
  };
};

/* ── upkeep ── */

const pmCompliance: Build = (look) => {
  const orders = look.data.orders.filter((order) => within(order.dueDate, look.filters) && order.dueDate <= look.data.today && look.at(order.locationId) && (!look.filters.technicianId || order.technicianId === look.filters.technicianId) && (!look.filters.assetId || order.assetId === look.filters.assetId) && (!look.filters.categoryId || look.asset(order.assetId)?.categoryId === look.filters.categoryId));
  return {
    columns: [text('hotel', 'Hotel'), text('schedule', 'Schedule'), text('frequency', 'Frequency'), num('due', 'Due', true), num('onTime', 'Done on time', true), num('late', 'Done late', true), num('overdue', 'Not done', true), num('skipped', 'Skipped', true), percent('compliance', 'Compliance'), money('cost', 'Cost')],
    rows: [...new Set(orders.map((order) => order.scheduleId))].map((id) => {
      const own = orders.filter((order) => order.scheduleId === id);
      const done = own.filter((order) => order.completedAt && ['completed', 'verified'].includes(order.status));
      const onTime = done.filter((order) => (day(order.completedAt) as string) <= order.dueDate).length;
      const skipped = own.filter((order) => order.status === 'skipped').length;
      return row({ hotel: look.hotel(own[0].hotelId), schedule: own[0].scheduleName, frequency: look.data.schedules.find((schedule) => schedule.id === id)?.frequency, due: own.length, onTime, late: done.length - onTime, overdue: own.length - done.length - skipped, skipped, compliance: share(onTime, own.length - skipped), cost: round2(sum(done, (order) => order.cost)) }, '/hotel-management/maintenance');
    }).sort((a, b) => Number(a.compliance ?? 101) - Number(b.compliance ?? 101)),
  };
};

const warranty: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), text('provider', 'Provider'), date('start', 'Warranty from'), date('expiry', 'Warranty until'), num('left', 'Days left'), num('claims', 'Claims', true), money('price', 'Purchase price')],
  rows: look.data.assets.filter((asset) => held(asset) && asset.warrantyExpiry && within(asset.warrantyExpiry, look.filters) && look.assetMatches(asset)).sort((a, b) => String(a.warrantyExpiry).localeCompare(String(b.warrantyExpiry))).map((asset) => row({ hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, category: look.category(asset.categoryId), provider: asset.warrantyProvider, start: asset.warrantyStart, expiry: asset.warrantyExpiry, left: daysBetween(look.data.today, asset.warrantyExpiry as string), claims: look.data.claims.filter((claim) => claim.assetId === asset.id).length, price: asset.purchasePrice }, assetHref(asset.id))),
});
const amc: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('number', 'Contract no.'), text('vendor', 'Service provider'), date('start', 'From'), date('end', 'Until'), num('left', 'Days left'), money('value', 'Value'), num('assets', 'Assets covered', true), num('visits', 'Visits planned', true), num('done', 'Visits made', true), num('missed', 'Visits missed', true), num('renewals', 'Renewals')],
  rows: look.data.contracts.filter((contract) => within(contract.endDate, look.filters) && (!look.filters.vendorId || contract.vendorId === look.filters.vendorId)).sort((a, b) => a.endDate.localeCompare(b.endDate)).map((contract) => row({ hotel: look.hotel(contract.hotelId), number: contract.number, vendor: look.vendor(contract.vendorId), start: contract.startDate, end: contract.endDate, left: daysBetween(look.data.today, contract.endDate), value: contract.value, assets: look.data.assets.filter((asset) => held(asset) && coverageOf(asset, [{ ...contract, active: true }], contract.endDate).amc).length, visits: contract.visits.length, done: contract.visits.filter((visit) => visit.status === 'completed').length, missed: contract.visits.filter((visit) => visit.status === 'missed' || (visit.status === 'pending' && visit.date < look.data.today)).length, renewals: contract.renewals.length }, `/hotel-management/amc?id=${contract.id}`)),
});

const missing: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), text('place', 'Last location'), num('quantity', 'Quantity', true), text('state', 'State'), text('condition', 'Condition'), text('responsible', 'Responsible'), date('verified', 'Last verified'), money('price', 'Purchase price')],
  rows: look.data.assets.filter((asset) => held(asset) && (asset.status === 'missing' || ['Damaged', 'Unusable'].includes(asset.condition)) && look.assetMatches(asset)).map((asset) => row({ hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, category: look.category(asset.categoryId), place: look.place(asset.locationId), quantity: asset.quantity, state: asset.status === 'missing' ? 'Missing' : 'Damaged', condition: asset.condition, responsible: look.user(asset.responsibleUserId), verified: day(asset.lastVerifiedAt), price: asset.purchasePrice }, assetHref(asset.id))).sort((a, b) => String(b.state).localeCompare(String(a.state)) || byCode(a, b)),
});

const verification: Build = (look) => ({
  columns: [text('number', 'Verification no.'), date('date', 'Started'), text('hotel', 'Hotel'), text('scope', 'Scope'), text('code', 'Code'), text('name', 'Asset or item'), text('expectedAt', 'Expected at'), num('expected', 'Expected'), num('found', 'Found'), num('difference', 'Difference'), text('result', 'Result'), text('foundAt', 'Found at'), text('by', 'Checked by'), text('note', 'Note'), text('status', 'Status')],
  rows: look.data.verifications.filter((session) => session.status !== 'cancelled' && within(session.createdAt, look.filters)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((session) => [
    ...session.lines.filter((line) => line.result && (!look.filters.status || line.result === look.filters.status) && look.at(line.locationId)).map((line) => row({ number: session.number, date: day(session.createdAt), hotel: look.hotel(session.hotelId), scope: session.scopeName, code: line.code, name: line.name, expectedAt: look.place(line.locationId), expected: line.expected, found: line.found, difference: round3((line.found ?? 0) - line.expected), result: VERIFY_LABEL[line.result!], foundAt: look.place(line.foundLocationId), by: line.byName, note: line.note, status: session.status }, `/hotel-management/verification?id=${session.id}`)),
    ...(look.filters.status ? [] : session.unregistered.map((entry) => row({ number: session.number, date: day(session.createdAt), hotel: look.hotel(session.hotelId), scope: session.scopeName, code: null, name: entry.description, expectedAt: null, expected: 0, found: 1, difference: 1, result: 'Not on the register', foundAt: look.place(entry.locationId), by: entry.byName, note: entry.note, status: session.status }, `/hotel-management/verification?id=${session.id}`))),
  ]),
});

const replacement: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('code', 'Asset code'), text('name', 'Asset'), text('category', 'Category'), num('age', 'Age (years)'), money('price', 'Purchase price'), money('book', 'Book value', false), num('repairs', 'Repairs', true), money('repairCost', 'Repair cost'), percent('ratio', 'Repair cost of price'), num('downtime', 'Downtime (hours)', true), money('replacementCost', 'Replacement cost', false), text('reasons', 'Why assess')],
  rows: look.data.assets.filter((asset) => held(asset) && look.assetMatches(asset)).flatMap((asset) => {
    const reasons = [...replacementReasons(asset, look.data.settings.replacement), ...(asset.replacementFlag ? [asset.replacementFlag.reason] : [])];
    if (!reasons.length) return [];
    const request = look.data.disposals.filter((entry) => entry.assetId === asset.id && entry.replacementCost).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return [row({ hotel: look.hotel(asset.hotelId), code: asset.code, name: asset.name, category: look.category(asset.categoryId), age: asset.purchaseDate ? Math.round((daysBetween(asset.purchaseDate, look.data.today) / 365) * 10) / 10 : null, price: asset.purchasePrice, book: bookValue(asset, look.categoryOf(asset.categoryId), look.data.settings.depreciation, look.data.today), repairs: asset.repairCount, repairCost: asset.repairCost, ratio: asset.purchasePrice ? share(asset.repairCost, asset.purchasePrice) : null, downtime: Math.round(asset.downtimeMinutes / 6) / 10, replacementCost: request?.replacementCost ?? null, reasons: [...new Set(reasons)].join('; ') }, assetHref(asset.id))];
  }).sort((a, b) => Number(b.ratio ?? 0) - Number(a.ratio ?? 0)),
});

const roomDowntime: Build = (look) => ({
  columns: [text('hotel', 'Hotel'), text('building', 'Building'), text('floor', 'Floor'), text('room', 'Room'), num('complaints', 'Complaints', true), num('closed', 'Repairs closed', true), money('cost', 'Repair cost'), num('downtime', 'Equipment downtime (hours)', true), num('blocks', 'Times blocked', true), num('blocked', 'Blocked (hours)', true), text('now', 'Blocked now')],
  rows: look.data.places.filter((place) => place.type === 'room' && look.at(place.id)).map((room) => {
    const repairs = look.data.repairs.filter((repair) => within(repair.reportedAt, look.filters) && isWithin(repair.locationId, room.id, look.index));
    const start = `${look.filters.from}T00:00:00+05:30`;
    const end = new Date(Math.min(Date.parse(`${addDays(look.filters.to, 1)}T00:00:00+05:30`), Date.parse(look.data.now))).toISOString();
    const blocks = look.data.roomBlocks.filter((block) => block.roomId === room.id).map((block) => Math.max(0, Date.parse(block.to && block.to < end ? block.to : end) - Math.max(Date.parse(block.from), Date.parse(start)))).filter((length) => length > 0);
    return row({ hotel: look.hotel(room.hotelId), building: look.part(room.id, 'building'), floor: look.part(room.id, 'floor'), room: room.name, complaints: repairs.length, closed: repairs.filter((repair) => repair.status === 'closed').length, cost: round2(sum(repairs, (repair) => repair.totalCost)), downtime: Math.round(sum(repairs, (repair) => repair.downtimeMinutes) / 6) / 10, blocks: blocks.length, blocked: Math.round((sum(blocks, (length) => length) / 3_600_000) * 10) / 10, now: room.blocked ? 'Yes' : 'No' }, `/hotel-management/rooms/${room.id}`);
  }).filter((entry) => Number(entry.complaints) > 0 || Number(entry.blocks) > 0 || entry.now === 'Yes').sort((a, b) => Number(b.blocked) - Number(a.blocked) || Number(b.complaints) - Number(a.complaints)),
});

const disposal: Build = (look) => ({
  columns: [text('number', 'Request no.'), date('date', 'Requested'), text('hotel', 'Hotel'), text('asset', 'Asset'), text('kind', 'Request'), text('method', 'Method'), text('reason', 'Reason'), money('purchase', 'Purchase value'), money('repairCost', 'Repair cost'), money('salvage', 'Expected salvage'), money('proceeds', 'Proceeds'), text('buyer', 'Buyer'), text('reference', 'Payment reference'), date('disposed', 'Disposed'), text('status', 'Status')],
  rows: look.data.disposals.filter((entry) => within(entry.disposedOn ?? entry.createdAt, look.filters) && (!look.filters.status || entry.status === look.filters.status) && (!look.filters.assetId || entry.assetId === look.filters.assetId) && (!look.filters.categoryId || look.asset(entry.assetId)?.categoryId === look.filters.categoryId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((entry) => row({ number: entry.number, date: day(entry.createdAt), hotel: look.hotel(entry.hotelId), asset: `${entry.assetCode} ${entry.assetName}`, kind: entry.kind, method: entry.method, reason: entry.reason, purchase: entry.purchaseValue, repairCost: entry.repairCost, salvage: entry.salvageValue, proceeds: entry.proceeds, buyer: entry.buyer, reference: entry.paymentReference, disposed: entry.disposedOn, status: entry.status }, `/hotel-management/disposal?id=${entry.id}`)),
});

const budget: Build = (look) => {
  const spend = maintenanceSpend(look.data, look.filters.from, look.filters.to);
  return {
    columns: [text('hotel', 'Hotel'), text('costCenter', 'Cost centre'), text('month', 'Month'), money('budget', 'Budget'), ...spendColumns.slice(0, 3), money('total', 'Actual'), money('variance', 'Left of budget'), percent('used', 'Used')],
    rows: look.data.hotels.flatMap((hotel) => monthsBetween(look.filters.from, look.filters.to).map((month) => {
      const actual = spendRow(spend.filter((entry) => entry.hotelId === hotel.id && entry.date.startsWith(month)));
      const planned = budgetFor(hotel, month);
      return row({ hotel: hotel.name, costCenter: hotel.costCenter, month: monthLabel(month), budget: planned, ...actual, variance: planned === null ? null : round2(planned - actual.total), used: planned ? share(actual.total, planned) : null });
    })),
  };
};

/* ── the list ── */

export interface ReportDef { id: string; title: string; group: 'Assets' | 'Stock' | 'Repairs' | 'Maintenance' | 'Control'; filters: readonly ReportFilter[]; build: Build; /** The usual period: the last 12 months, this month, or a year ahead for expiries. */ period?: 'year' | 'month' | 'ahead' }
const ASSET_FILTERS = ['building', 'floor', 'room', 'category', 'asset', 'vendor', 'condition', 'status'] as const;
const REPAIR_FILTERS = ['dates', 'building', 'floor', 'room', 'category', 'asset', 'vendor', 'technician', 'status'] as const;

export const REPORTS: readonly ReportDef[] = [
  { id: 'asset-register', title: 'Consolidated asset register', group: 'Assets', filters: ASSET_FILTERS, build: consolidated },
  { id: 'hotel-assets', title: 'Hotel-wise assets', group: 'Assets', filters: ['category', 'vendor', 'condition'], build: hotelWise },
  { id: 'room-assets', title: 'Room-wise assets', group: 'Assets', filters: ['building', 'floor', 'room', 'category', 'condition', 'status'], build: roomWise },
  { id: 'ac-equipment', title: 'AC equipment', group: 'Assets', filters: ['building', 'floor', 'room', 'vendor', 'condition', 'status'], build: categoryRegister(['AC']) },
  { id: 'furniture', title: 'Furniture', group: 'Assets', filters: ['building', 'floor', 'room', 'vendor', 'condition', 'status'], build: categoryRegister(['FUR']) },
  { id: 'condition', title: 'Equipment condition', group: 'Assets', filters: ASSET_FILTERS, build: condition },
  { id: 'stock-summary', title: 'Stock summary', group: 'Stock', filters: ['dates'], period: 'month', build: stockSummary },
  { id: 'stock-ledger', title: 'Stock movement ledger', group: 'Stock', filters: ['dates'], period: 'month', build: stockLedger },
  { id: 'low-stock', title: 'Low stock', group: 'Stock', filters: [], build: lowStockReport },
  { id: 'dead-stock', title: 'Dead stock', group: 'Stock', filters: [], build: deadStock },
  { id: 'transfers', title: 'Asset transfers', group: 'Assets', filters: ['dates', 'category', 'asset', 'vendor', 'status'], period: 'year', build: transferReport },
  { id: 'repairs', title: 'Complete repair report', group: 'Repairs', filters: REPAIR_FILTERS, period: 'year', build: completeRepair },
  { id: 'asset-repairs', title: 'Asset-wise repair history', group: 'Repairs', filters: REPAIR_FILTERS, period: 'year', build: assetRepairs },
  { id: 'hotel-expenditure', title: 'Hotel-wise repair expenditure', group: 'Repairs', filters: ['dates'], period: 'year', build: hotelSpend },
  { id: 'monthly-expenditure', title: 'Monthly maintenance expenditure', group: 'Repairs', filters: ['dates'], period: 'year', build: monthlySpend },
  { id: 'technicians', title: 'Technician performance', group: 'Repairs', filters: ['dates', 'category', 'technician'], period: 'year', build: technicians },
  { id: 'vendors', title: 'Vendor performance', group: 'Repairs', filters: ['dates', 'category', 'vendor'], period: 'year', build: vendorReport },
  { id: 'pm-compliance', title: 'Preventive maintenance compliance', group: 'Maintenance', filters: ['dates', 'building', 'floor', 'room', 'category', 'asset', 'technician'], period: 'year', build: pmCompliance },
  { id: 'warranty-expiry', title: 'Warranty expiry', group: 'Maintenance', filters: ['dates', 'category', 'vendor'], period: 'ahead', build: warranty },
  { id: 'amc-renewal', title: 'AMC renewal', group: 'Maintenance', filters: ['dates', 'vendor'], period: 'ahead', build: amc },
  { id: 'missing-damaged', title: 'Missing and damaged assets', group: 'Control', filters: ['building', 'floor', 'room', 'category', 'condition'], build: missing },
  { id: 'verification', title: 'Physical verification', group: 'Control', filters: ['dates', 'building', 'floor', 'room', 'status'], period: 'year', build: verification },
  { id: 'replacement', title: 'Equipment replacement analysis', group: 'Control', filters: ['category', 'condition'], build: replacement },
  { id: 'room-downtime', title: 'Room maintenance and downtime', group: 'Maintenance', filters: ['dates', 'building', 'floor', 'room'], period: 'year', build: roomDowntime },
  { id: 'disposal', title: 'Disposal register', group: 'Control', filters: ['dates', 'category', 'asset', 'status'], period: 'year', build: disposal },
  { id: 'budget', title: 'Budget vs actual maintenance cost', group: 'Repairs', filters: ['dates'], period: 'year', build: budget },
];
export const reportById = (id: string) => REPORTS.find((report) => report.id === id);

export function defaultPeriod(report: Pick<ReportDef, 'period'>, today: string): { from: string; to: string } {
  if (report.period === 'ahead') return { from: today, to: addDays(today, 365) };
  if (report.period === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  const [year, month] = today.split('-').map(Number);
  return { from: new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10), to: today };
}

export function buildReport(id: string, data: ReportData, filters: ReportFilters): ReportResult & { title: string; totals: Record<string, number> } {
  const report = reportById(id);
  if (!report) throw new Error(`Unknown report ${id}`);
  const result = report.build(new Lookup(data, filters));
  const totals = Object.fromEntries(result.columns.filter((column) => column.total).map((column) => [column.key, round2(sum(result.rows, (entry) => entry[column.key] as number | null))]));
  return { ...result, title: report.title, totals };
}
