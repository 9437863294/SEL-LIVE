/**
 * The module's rules as plain functions: stock arithmetic, the workflows' allowed steps, due dates,
 * coverage, room comparison, depreciation and asset analytics. No I/O — tests/hotel-domain.test.mjs.
 */

import type { HotelSettings } from './settings';
import {
  addDays, daysBetween, round2, round3, sum, GONE_STATUSES, REPAIR_DONE,
  type AmcContract, type ApprovalKind, type ApprovalLevel, type AssetCategory, type AssetStatus, type Coverage, type Frequency, type HotelAsset, type HotelLocation, type HotelRepair, type MovementType, type RepairStatus, type RoomType, type StockBalance, type StockDocStatus, type StockDocument, type TransferStatus,
} from './types';

/** A rule the caller broke; the message is shown as is. */
export class HotelRuleError extends Error {
  readonly status: number;
  readonly details?: unknown;
  constructor(message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'HotelRuleError';
    this.status = status;
    this.details = details;
  }
}

/* ── stock ── */

export type BalanceNumbers = Pick<StockBalance, 'opening' | 'received' | 'issued' | 'returned' | 'transferIn' | 'transferOut' | 'damaged' | 'adjusted' | 'reserved' | 'onHand' | 'available' | 'averageCost' | 'value'>;
export const EMPTY_BALANCE: BalanceNumbers = { opening: 0, received: 0, issued: 0, returned: 0, transferIn: 0, transferOut: 0, damaged: 0, adjusted: 0, reserved: 0, onHand: 0, available: 0, averageCost: 0, value: 0 };

const INWARD: readonly MovementType[] = ['opening', 'receipt', 'return', 'transfer_in', 'adjust_in'];
const BUCKET: Record<Exclude<MovementType, 'reserve' | 'release'>, [keyof BalanceNumbers, 1 | -1]> = { opening: ['opening', 1], receipt: ['received', 1], issue: ['issued', 1], return: ['returned', 1], transfer_in: ['transferIn', 1], transfer_out: ['transferOut', 1], damage: ['damaged', 1], adjust_in: ['adjusted', 1], adjust_out: ['adjusted', -1] };

export interface MovementInput {
  type: MovementType;
  quantity: number;
  /** Cost of what comes in; ignored for what goes out (moving average). */
  rate?: number | null;
  /** Of an issue: how much of it was held in reserve for this purpose. */
  fromReserved?: number;
  /** Undoes an earlier movement of this type: the bucket goes down, stock moves the other way. */
  reverse?: boolean;
}

/** Apply one movement, or refuse it. Stock can never go below zero, nor below what is reserved. */
export function applyMovement(balance: BalanceNumbers, movement: MovementInput, label = 'this item'): { next: BalanceNumbers; change: number; reservedChange: number; rate: number } {
  const quantity = round3(movement.quantity);
  if (!(quantity > 0)) throw new HotelRuleError(`Enter a quantity above zero for ${label}.`);
  if (movement.type === 'reserve') {
    if (quantity > balance.available) throw new HotelRuleError(`Only ${balance.available} of ${label} is available to reserve.`, 409);
    const reserved = round3(balance.reserved + quantity);
    return { next: { ...balance, reserved, available: round3(balance.onHand - reserved) }, change: 0, reservedChange: quantity, rate: balance.averageCost };
  }
  if (movement.type === 'release') {
    const released = Math.min(quantity, balance.reserved);
    const reserved = round3(balance.reserved - released);
    return { next: { ...balance, reserved, available: round3(balance.onHand - reserved) }, change: 0, reservedChange: -released, rate: balance.averageCost };
  }
  const inward = INWARD.includes(movement.type) !== Boolean(movement.reverse);
  const [bucket, sign] = BUCKET[movement.type];
  const fromReserved = inward ? 0 : round3(Math.min(movement.fromReserved ?? 0, quantity, balance.reserved));
  if (!inward && quantity - fromReserved > balance.available + 1e-9) {
    throw new HotelRuleError(`Not enough stock of ${label}: ${balance.available} available, ${round3(quantity - fromReserved)} needed.`, 409);
  }
  const change = inward ? quantity : -quantity;
  const onHand = round3(balance.onHand + change);
  const reserved = round3(balance.reserved - fromReserved);
  const rate = inward ? Math.max(0, movement.rate ?? balance.averageCost) : movement.reverse ? Math.max(0, movement.rate ?? balance.averageCost) : balance.averageCost;
  const value = onHand <= 0 ? 0 : Math.max(0, round2(balance.value + change * rate));
  return {
    next: { ...balance, [bucket]: round3((balance[bucket] as number) + quantity * sign * (movement.reverse ? -1 : 1)), onHand, reserved, available: round3(onHand - reserved), value, averageCost: onHand > 0 ? round2(value / onHand) : balance.averageCost },
    change,
    reservedChange: fromReserved ? -fromReserved : 0,
    rate: round2(rate),
  };
}

/** Which stock request steps are allowed from where. */
export const STOCK_FLOW = {
  submit: { from: ['draft', 'rejected'], label: 'Submit' },
  cancel: { from: ['draft', 'requested', 'approved', 'rejected', 'ordered'], label: 'Cancel' },
  order: { from: ['approved'], label: 'Mark ordered' },
  dispatch: { from: ['approved'], label: 'Dispatch' },
  receive: { from: ['dispatched', 'partially_received', 'approved', 'ordered'], label: 'Receive' },
  settle: { from: ['partially_received', 'dispatched', 'discrepancy'], label: 'Close with difference' },
} as const satisfies Record<string, { from: readonly StockDocStatus[]; label: string }>;
export type StockAction = keyof typeof STOCK_FLOW;

export const openQuantity = (line: { quantity: number; doneQuantity: number; shortQuantity?: number }) => round3(Math.max(0, line.quantity - line.doneQuantity - (line.shortQuantity ?? 0)));

/** Items at or under their reorder level at a hotel, counting all its stores together. */
export function lowStock(items: readonly { id: string; reorderLevel: number; minimumLevel: number; active: boolean }[], balances: readonly Pick<StockBalance, 'hotelId' | 'itemId' | 'available'>[]): { hotelId: string; itemId: string; available: number; level: 'out' | 'minimum' | 'reorder' }[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const totals = new Map<string, { hotelId: string; itemId: string; available: number }>();
  for (const balance of balances) {
    const key = `${balance.hotelId}|${balance.itemId}`;
    const entry = totals.get(key) ?? { hotelId: balance.hotelId, itemId: balance.itemId, available: 0 };
    entry.available = round3(entry.available + balance.available);
    totals.set(key, entry);
  }
  return [...totals.values()].flatMap((entry) => {
    const item = byId.get(entry.itemId);
    const threshold = Math.max(item?.reorderLevel ?? 0, item?.minimumLevel ?? 0);
    if (!item?.active || threshold <= 0 || entry.available > threshold) return [];
    return [{ ...entry, level: entry.available <= 0 ? ('out' as const) : entry.available <= item.minimumLevel ? ('minimum' as const) : ('reorder' as const) }];
  });
}

/* ── workflows ── */

export const TRANSFER_FLOW = {
  submit: { from: ['draft', 'rejected'], label: 'Request' },
  cancel: { from: ['draft', 'requested', 'approved', 'rejected'], label: 'Cancel' },
  dispatch: { from: ['approved'], label: 'Dispatch' },
  transit: { from: ['dispatched'], label: 'Mark in transit' },
  receive: { from: ['dispatched', 'in_transit'], label: 'Receive' },
  complete: { from: ['received'], label: 'Complete' },
  resolve: { from: ['discrepancy'], label: 'Settle difference' },
} as const satisfies Record<string, { from: readonly TransferStatus[]; label: string }>;
export type TransferAction = keyof typeof TRANSFER_FLOW;

export const REPAIR_FLOW = {
  assign: { from: ['reported', 'assigned', 'inspection', 'reopened', 'awaiting_parts', 'awaiting_vendor', 'under_repair'], label: 'Assign technician' },
  inspect: { from: ['assigned', 'reopened'], label: 'Start inspection' },
  estimate: { from: ['inspection'], label: 'Submit findings and estimate' },
  parts: { from: ['awaiting_parts', 'awaiting_vendor', 'under_repair'], label: 'Issue spare parts' },
  return_parts: { from: ['awaiting_parts', 'awaiting_vendor', 'under_repair', 'testing', 'repaired'], label: 'Return unused parts' },
  start: { from: ['awaiting_parts', 'awaiting_vendor'], label: 'Start repair' },
  test: { from: ['under_repair'], label: 'Start testing' },
  test_failed: { from: ['testing'], label: 'Test failed' },
  repaired: { from: ['testing'], label: 'Test passed' },
  submit: { from: ['repaired'], label: 'Send for verification' },
  verify: { from: ['awaiting_verification'], label: 'Verify and close' },
  send_back: { from: ['awaiting_verification'], label: 'Send back' },
  reopen: { from: ['closed'], label: 'Reopen' },
  beyond_repair: { from: ['inspection', 'awaiting_approval', 'awaiting_parts', 'awaiting_vendor', 'under_repair', 'testing'], label: 'Beyond economical repair' },
  cancel: { from: ['reported', 'assigned', 'inspection', 'awaiting_approval', 'awaiting_parts', 'awaiting_vendor', 'reopened'], label: 'Cancel' },
} as const satisfies Record<string, { from: readonly RepairStatus[]; label: string }>;
export type RepairAction = keyof typeof REPAIR_FLOW;

export function requireStep<S extends string>(flow: Record<string, { from: readonly S[]; label: string }>, action: string, status: S, statusLabel: string = status): void {
  const step = Object.hasOwn(flow, action) ? flow[action] : undefined;
  if (!step) throw new HotelRuleError('Unknown action.');
  if (!step.from.includes(status)) throw new HotelRuleError(`“${step.label}” is not possible while this is ${statusLabel.replaceAll('_', ' ').toLowerCase()}. Reload to see where it stands.`, 409);
}

/** Where an approved (or approval-free) estimate goes next. */
export function afterEstimate(repair: Pick<HotelRepair, 'external' | 'parts'>): RepairStatus {
  if (repair.parts.some((part) => part.planned > part.issued - part.returned)) return 'awaiting_parts';
  return repair.external ? 'awaiting_vendor' : 'under_repair';
}

export const repairTotal = (repair: Pick<HotelRepair, 'partsCost' | 'costs'>) => round2(repair.partsCost + repair.costs.labour + repair.costs.transport + repair.costs.other + repair.costs.tax);
export const isOpenRepair = (repair: Pick<HotelRepair, 'status'>) => !REPAIR_DONE.includes(repair.status);
export const isOverdueRepair = (repair: Pick<HotelRepair, 'status' | 'targetAt'>, now: string) => isOpenRepair(repair) && repair.targetAt < now;

/* ── approvals ── */

/**
 * The approval a request needs, or null for none. The most specific matching rule wins: named hotel,
 * then named category, then the highest amount it starts from.
 */
export function approvalLevels(settings: Pick<HotelSettings, 'approvals' | 'approvalRules'>, request: { kind: ApprovalKind; hotelId: string; categoryId?: string | null; amount: number }): ApprovalLevel[] | null {
  const mode = settings.approvals[request.kind];
  if (mode === 'off') return null;
  const matches = settings.approvalRules
    .filter((rule) => rule.kind === request.kind && request.amount >= rule.minAmount && (!rule.hotelIds.length || rule.hotelIds.includes(request.hotelId)) && (!rule.categoryIds.length || (request.categoryId ? rule.categoryIds.includes(request.categoryId) : false)))
    .sort((a, b) => Number(b.hotelIds.length > 0) - Number(a.hotelIds.length > 0) || Number(b.categoryIds.length > 0) - Number(a.categoryIds.length > 0) || b.minAmount - a.minAmount);
  if (matches.length) return matches[0].levels;
  return mode === 'always' ? [{ name: 'Approval', userIds: [], roles: [] }] : null;
}

/* ── dates ── */

const MONTHS: Partial<Record<Frequency, number>> = { Monthly: 1, Quarterly: 3, 'Half-yearly': 6, Annually: 12 };

/** The n-th occurrence, always counted from the start so the 31st comes back after a short month. */
export function occurrence(start: string, frequency: Frequency, intervalDays: number | null, n: number): string {
  if (frequency === 'Daily') return addDays(start, n);
  if (frequency === 'Weekly') return addDays(start, 7 * n);
  if (frequency === 'Custom interval') return addDays(start, Math.max(1, intervalDays ?? 1) * n);
  const months = (MONTHS[frequency] ?? 1) * n;
  const [year, month, day] = start.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** The first due date strictly after `after`. */
export function nextOccurrence(start: string, frequency: Frequency, intervalDays: number | null, after: string): string {
  if (start > after) return start;
  const step = frequency === 'Daily' ? 1 : frequency === 'Weekly' ? 7 : frequency === 'Custom interval' ? Math.max(1, intervalDays ?? 1) : (MONTHS[frequency] ?? 1) * 31;
  let n = Math.max(0, Math.floor(daysBetween(start, after) / step) - 1);
  while (occurrence(start, frequency, intervalDays, n) <= after) n += 1;
  return occurrence(start, frequency, intervalDays, n);
}

/** Service visits spread evenly over a contract's period, the last on or before its end. */
export function visitDates(start: string, end: string, count: number): string[] {
  const span = daysBetween(start, end);
  return Array.from({ length: Math.max(0, Math.floor(count)) }, (_, index) => addDays(start, Math.round((span * (index + 1)) / count)));
}

/** The alert milestone reached today: 90 days before, 60… Null when none is due. */
export function expiryMilestone(expiry: string, today: string, days: readonly number[]): number | null {
  const left = daysBetween(today, expiry);
  if (left < 0) return null;
  const reached = days.filter((day) => left <= day);
  return reached.length ? Math.min(...reached) : null;
}

/* ── cover ── */

export function coverageOf(asset: Pick<HotelAsset, 'id' | 'hotelId' | 'categoryId' | 'warrantyExpiry' | 'warrantyStart' | 'warrantyProvider'> | null, contracts: readonly AmcContract[], today: string): Coverage {
  if (!asset) return { warranty: null, amc: null };
  const contract = contracts
    .filter((entry) => entry.active !== false && entry.hotelId === asset.hotelId && entry.startDate <= today && entry.endDate >= today && (entry.assetIds.includes(asset.id) || entry.categoryIds.includes(asset.categoryId)))
    .sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
  const inWarranty = Boolean(asset.warrantyExpiry && asset.warrantyExpiry >= today && (!asset.warrantyStart || asset.warrantyStart <= today));
  return {
    warranty: inWarranty ? { until: asset.warrantyExpiry as string, provider: asset.warrantyProvider ?? null } : null,
    amc: contract ? { contractId: contract.id, number: contract.number, until: contract.endDate, vendorId: contract.vendorId } : null,
  };
}

/* ── places ── */

export type LocationIndex = Map<string, HotelLocation>;
export const indexLocations = (locations: readonly HotelLocation[]): LocationIndex => new Map(locations.map((location) => [location.id, location]));

/** From the building down to the place itself. A broken or looping parent chain simply ends. */
export function locationChain(id: string | null | undefined, index: LocationIndex): HotelLocation[] {
  const chain: HotelLocation[] = [];
  const seen = new Set<string>();
  for (let at = id ? index.get(id) : undefined; at && !seen.has(at.id); at = at.parentId ? index.get(at.parentId) : undefined) {
    seen.add(at.id);
    chain.unshift(at);
  }
  return chain;
}
export const locationPath = (id: string | null | undefined, index: LocationIndex) => locationChain(id, index).map((entry) => entry.name).join(' › ');
export const partOf = (id: string | null | undefined, type: HotelLocation['type'], index: LocationIndex) => locationChain(id, index).find((entry) => entry.type === type) ?? null;
/** The place and everything under it. */
export const isWithin = (id: string | null | undefined, ancestorId: string, index: LocationIndex) => locationChain(id, index).some((entry) => entry.id === ancestorId);

/* ── room numbers ── */

/** Two buildings of a hotel may both have a room 101; one building may not. */
export const roomKey = (name: string, parentId: string | null | undefined, index: LocationIndex) => `${partOf(parentId, 'building', index)?.id ?? ''}|${name.toLowerCase()}`;

/** `201-220`, `A101-A120`, or names separated by commas or lines, as single room names. */
export function expandRooms(text: string): string[] {
  return text.split(/[,\n]/).flatMap((part) => {
    const name = part.trim();
    const range = name.match(/^([A-Za-z-]*)(\d{1,9})\s*-\s*([A-Za-z-]*?)(\d{1,9})$/);
    if (!range || (range[3] && range[3].toLowerCase() !== range[1].toLowerCase())) return name ? [name.slice(0, 60)] : [];
    const [from, to] = [Number(range[2]), Number(range[4])];
    if (to < from || to - from > 299) throw new HotelRuleError(`“${name}” is not a usable range.`, 400, { fields: { rooms: `“${name}” is not a usable range.` } });
    return Array.from({ length: to - from + 1 }, (_, index) => `${range[1]}${String(from + index).padStart(range[2].length, '0')}`);
  });
}

/* ── room against its standard ── */

export interface RoomComparisonLine { label: string; categoryId: string; subcategory: string | null; expected: number; present: number; working: number; difference: number; state: 'ok' | 'missing' | 'excess' | 'faulty' | 'extra' }

/**
 * What the room holds against its type's standard list. Each asset counts once, towards the most
 * specific line it fits; anything no line asks for is listed as extra.
 */
export function compareRoom(template: RoomType['template'], assets: readonly HotelAsset[]): RoomComparisonLine[] {
  const present = assets.filter((asset) => !GONE_STATUSES.includes(asset.status) && asset.status !== 'missing' && asset.status !== 'in_transit');
  const taken = new Set<string>();
  const order = template.map((line, index) => ({ line, index })).sort((a, b) => Number(Boolean(b.line.subcategory)) - Number(Boolean(a.line.subcategory)));
  const result: RoomComparisonLine[] = new Array(template.length);
  for (const { line, index } of order) {
    const matching = present.filter((asset) => !taken.has(asset.id) && asset.categoryId === line.categoryId && (!line.subcategory || (asset.subcategory ?? '').toLowerCase() === line.subcategory.toLowerCase()));
    matching.forEach((asset) => taken.add(asset.id));
    const count = sum(matching, (asset) => asset.quantity);
    const working = sum(matching.filter((asset) => asset.status === 'working'), (asset) => asset.quantity);
    const difference = count - line.quantity;
    result[index] = { label: line.label, categoryId: line.categoryId, subcategory: line.subcategory, expected: line.quantity, present: count, working, difference, state: difference < 0 ? 'missing' : working < Math.min(count, line.quantity) ? 'faulty' : difference > 0 ? 'excess' : 'ok' };
  }
  const extra = present.filter((asset) => !taken.has(asset.id));
  return [...result, ...extra.map((asset) => ({ label: asset.name, categoryId: asset.categoryId, subcategory: asset.subcategory, expected: 0, present: asset.quantity, working: asset.status === 'working' ? asset.quantity : 0, difference: asset.quantity, state: 'extra' as const }))];
}

/* ── asset figures ── */

export function assetAnalytics(asset: Pick<HotelAsset, 'purchasePrice' | 'repairCost' | 'repairCount' | 'downtimeMinutes'>, repairs: readonly Pick<HotelRepair, 'breakdownAt' | 'status'>[], repeatDays: number) {
  const dates = repairs.filter((repair) => repair.status !== 'cancelled').map((repair) => repair.breakdownAt).sort();
  const repeats = dates.filter((at, index) => index > 0 && Date.parse(at) - Date.parse(dates[index - 1]) <= repeatDays * 86_400_000).length;
  return {
    lifetimeCost: round2(asset.repairCost),
    breakdowns: dates.length,
    averageCost: asset.repairCount ? round2(asset.repairCost / asset.repairCount) : 0,
    downtimeHours: Math.round(asset.downtimeMinutes / 6) / 10,
    repeatBreakdowns: repeats,
    costPercent: asset.purchasePrice ? Math.round((asset.repairCost / asset.purchasePrice) * 1000) / 10 : null,
  };
}

/** Why an asset should be assessed for replacement; empty when no threshold is crossed. */
export function replacementReasons(asset: Pick<HotelAsset, 'purchasePrice' | 'repairCost' | 'repairCount' | 'downtimeMinutes'>, limits: HotelSettings['replacement']): string[] {
  const reasons: string[] = [];
  if (asset.repairCount >= limits.repairs) reasons.push(`${asset.repairCount} repairs (limit ${limits.repairs})`);
  if (asset.purchasePrice && (asset.repairCost / asset.purchasePrice) * 100 >= limits.costPercent) reasons.push(`repairs cost ${Math.round((asset.repairCost / asset.purchasePrice) * 100)}% of its price (limit ${limits.costPercent}%)`);
  if (asset.downtimeMinutes / 60 >= limits.downtimeHours) reasons.push(`${Math.round(asset.downtimeMinutes / 60)} hours out of use (limit ${limits.downtimeHours})`);
  return reasons;
}

/** Book value on a day under the company's depreciation policy; null when it is off or unpriced. */
export function bookValue(asset: Pick<HotelAsset, 'purchasePrice' | 'purchaseDate' | 'installationDate' | 'usefulLifeYears' | 'status'>, category: Pick<AssetCategory, 'usefulLifeYears' | 'salvagePercent'> | undefined, policy: HotelSettings['depreciation'], today: string): number | null {
  const from = asset.purchaseDate ?? asset.installationDate;
  if (!policy.enabled || !asset.purchasePrice || !from) return null;
  if (asset.status === 'disposed') return 0;
  const life = asset.usefulLifeYears || category?.usefulLifeYears || policy.defaultLifeYears;
  const salvage = round2((asset.purchasePrice * (category?.salvagePercent ?? policy.defaultSalvagePercent)) / 100);
  const years = Math.max(0, daysBetween(from, today)) / 365;
  if (years >= life) return salvage;
  if (policy.method === 'straight_line') return round2(asset.purchasePrice - ((asset.purchasePrice - salvage) * years) / life);
  const rate = 1 - Math.pow(Math.max(salvage, 1) / asset.purchasePrice, 1 / life);
  return Math.max(salvage, round2(asset.purchasePrice * Math.pow(1 - rate, years)));
}

export const serialKey = (serial: string | null | undefined) => (serial ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') || null;

/** The status a newly registered or relocated asset takes from where it is. */
export function statusAt(location: Pick<HotelLocation, 'type'> | null | undefined, asset: { condition: string }, current?: AssetStatus): AssetStatus {
  if (current === 'faulty' || current === 'under_repair') return current;
  if (asset.condition === 'Damaged' || asset.condition === 'Unusable') return 'faulty';
  if (location?.type === 'store') return 'in_store';
  // Placed in a room or area, it is in use; without a place it is still to be installed.
  return location ? 'working' : 'awaiting_installation';
}

/** Vendor scorecard from the repairs they did. */
export function vendorPerformance(repairs: readonly HotelRepair[]) {
  const done = repairs.filter((repair) => repair.status === 'closed');
  const hours = (from: string | null, to: string | null) => (from && to ? Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000) : null);
  const average = (values: (number | null)[]) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length ? Math.round((sum(known, (value) => value) / known.length) * 10) / 10 : null;
  };
  return {
    jobs: repairs.length,
    completed: done.length,
    responseHours: average(repairs.map((repair) => hours(repair.vendorSentAt, repair.startedAt))),
    completionHours: average(done.map((repair) => hours(repair.vendorSentAt ?? repair.startedAt, repair.completedAt))),
    totalCost: round2(sum(done, (repair) => repair.totalCost)),
    averageCost: done.length ? round2(sum(done, (repair) => repair.totalCost) / done.length) : null,
    repeatComplaints: sum(repairs, (repair) => repair.reopenCount),
    quality: average(done.map((repair) => repair.serviceQuality)),
    onTimePercent: done.length ? Math.round((done.filter((repair) => repair.completedAt && repair.completedAt <= repair.targetAt).length / done.length) * 100) : null,
  };
}

export const documentValue = (document: Pick<StockDocument, 'lines'>) => round2(sum(document.lines, (line) => line.quantity * (line.rate ?? 0)));
