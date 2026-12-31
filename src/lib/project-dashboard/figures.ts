/**
 * The figures of the Project Dashboard, added up from rows the modules' own sources have already
 * worked out (status, days left, what is paid). Nothing is decided here that a module decides: this
 * only counts, sums and says what falls due next.
 *
 * Pure: no Firebase, no React.
 */

import type { DataRow, DataValue } from '../app-data/types.ts';
import type { PaidRequisition } from './roi-payments.ts';
import { againstWords, noReturnText, type RoiFigures } from './roi-settings.ts';
import type { BoqWorth, ScopeStatus } from './scopes.ts';

/** "Soon", everywhere on this page: what falls due within these days. */
export const SOON_DAYS = 30;

const no = (value: DataValue | undefined): number => (typeof value === 'number' ? value : 0);
const word = (value: DataValue | undefined): string => (typeof value === 'string' ? value : '');
const sum = (rows: readonly DataRow[], key: string): number => Math.round(rows.reduce((total, row) => total + no(row.values[key]), 0) * 100) / 100;
const isPast = (row: DataRow, key = 'days_left'): boolean => typeof row.values[key] === 'number' && (row.values[key] as number) < 0;
const isSoon = (row: DataRow, key = 'days_left'): boolean => typeof row.values[key] === 'number' && (row.values[key] as number) >= 0 && (row.values[key] as number) <= SOON_DAYS;

export interface NextDate {
  date: string;
  days: number;
  what: string;
}

/** The nearest date still to come. */
function nextOf(rows: readonly DataRow[], dateKey: string, nameKey: string, daysKey = 'days_left'): NextDate | null {
  const ahead = rows.filter((row) => word(row.values[dateKey]) && typeof row.values[daysKey] === 'number' && (row.values[daysKey] as number) >= 0);
  const first = ahead.sort((a, b) => no(a.values[daysKey]) - no(b.values[daysKey]))[0];
  return first ? { date: word(first.values[dateKey]), days: no(first.values[daysKey]), what: word(first.values[nameKey]) } : null;
}

export interface Line {
  label: string;
  count: number;
  amount: number;
}

/** Rows gathered under one of their values, the largest first. */
function linesBy(rows: readonly DataRow[], key: string, amountKey: string | null, unnamed: string): Line[] {
  const found = new Map<string, Line>();
  for (const row of rows) {
    const label = word(row.values[key]) || unnamed;
    const line = found.get(label) ?? { label, count: 0, amount: 0 };
    line.count += 1;
    line.amount = Math.round((line.amount + (amountKey ? no(row.values[amountKey]) : 0)) * 100) / 100;
    found.set(label, line);
  }
  return [...found.values()].sort((a, b) => b.amount - a.amount || b.count - a.count || a.label.localeCompare(b.label));
}

/** The first `shown` lines, the rest added together so the whole still adds up. */
export function foldLines(lines: readonly Line[], shown: number, rest = 'Everything else'): Line[] {
  if (lines.length <= shown) return [...lines];
  const others = lines.slice(shown - 1);
  return [...lines.slice(0, shown - 1), { label: rest, count: others.reduce((so, line) => so + line.count, 0), amount: Math.round(others.reduce((so, line) => so + line.amount, 0) * 100) / 100 }];
}

/* ── Money out ───────────────────────────────────────────────────────────────────────────────── */

export interface SpendFigures {
  paid: number;
  paidThisMonth: number;
  /** Received by finance and still to be paid. */
  waiting: number;
  waitingCount: number;
  heads: Line[];
  /** By 'YYYY-MM' of the payment. */
  months: { month: string; paid: number }[];
}

const isLive = (row: DataRow): boolean => word(row.values.status) !== 'Cancelled';
const isPaid = (row: DataRow): boolean => no(row.values.paid) > 0;
/** What `waiting` below comes to. */
export const waitingToPay = (requisitions: readonly DataRow[]): number => sum(requisitions.filter((row) => isLive(row) && no(row.values.balance) > 0), 'balance');
/** The requisitions `paid` below is the sum of, for ROI to find the bank account each was paid from. */
export const paidRequisitions = (requisitions: readonly DataRow[]): PaidRequisition[] =>
  requisitions.filter((row) => isLive(row) && isPaid(row)).map((row) => ({ id: row.id, receptionNo: word(row.values.reception_no), requestNo: word(row.values.expense_no), paid: no(row.values.paid), date: (word(row.values.paid_on) || word(row.values.date)).slice(0, 10) }));

/**
 * What was paid for the project and what is still to be paid, from Daily Requisition alone (the user's
 * choice, 2026-12-29). A cancelled requisition is in neither, as in that module's reports, so the two
 * totals are the project's line on its Project Analysis report. `heads` is by expense request number.
 */
export function spendFigures(requisitions: readonly DataRow[], heads: ReadonlyMap<string, string>, today: string): SpendFigures {
  const rows = requisitions
    .filter(isLive)
    .map((row): DataRow => ({ ...row, values: { ...row.values, head: heads.get(word(row.values.expense_no)) ?? '' } }));
  const paid = rows.filter(isPaid);
  const waiting = rows.filter((row) => no(row.values.balance) > 0);
  const months = new Map<string, number>();
  for (const row of paid) {
    const month = word(row.values.paid_on).slice(0, 7);
    if (month) months.set(month, Math.round(((months.get(month) ?? 0) + no(row.values.paid)) * 100) / 100);
  }
  return {
    paid: sum(paid, 'paid'), paidThisMonth: months.get(today.slice(0, 7)) ?? 0, waiting: sum(waiting, 'balance'), waitingCount: waiting.length,
    heads: linesBy(paid, 'head', 'paid', 'No head of account'), months: [...months].map(([month, amount]) => ({ month, paid: amount })).sort((a, b) => a.month.localeCompare(b.month)),
  };
}

export interface SiteAccountFigures {
  received: number;
  spent: number;
  balance: number;
  lastSpent: string | null;
}

export const siteAccountFigures = (rows: readonly DataRow[]): SiteAccountFigures => ({
  received: sum(rows, 'received'), spent: sum(rows, 'spent'), balance: sum(rows, 'balance'),
  lastSpent: rows.map((row) => word(row.values.last_spent)).filter(Boolean).sort().at(-1) ?? null,
});

/* ── What is committed ───────────────────────────────────────────────────────────────────────── */

export interface OrderFigures {
  count: number;
  value: number;
  /** Value of what has been accepted at site against them. */
  received: number;
  late: number;
  drafts: number;
}

export function orderFigures(rows: readonly DataRow[]): OrderFigures {
  const placed = rows.filter((row) => ['Issued', 'Received'].includes(word(row.values.status)));
  return {
    count: placed.length, value: sum(placed, 'value'),
    received: Math.round(placed.reduce((total, row) => total + (no(row.values.value) * no(row.values.received_pct)) / 100, 0) * 100) / 100,
    late: placed.filter((row) => isPast(row)).length, drafts: rows.filter((row) => word(row.values.status) === 'Draft').length,
  };
}

export interface WorkOrderFigures {
  count: number;
  value: number;
  billed: number;
  balance: number;
}

export function workOrderFigures(rows: readonly DataRow[]): WorkOrderFigures {
  const live = rows.filter((row) => word(row.values.status) !== 'Cancelled');
  return { count: live.length, value: sum(live, 'value'), billed: sum(live, 'billed'), balance: sum(live, 'balance') };
}

export interface SubcontractorBillFigures {
  pending: number;
  pendingAmount: number;
}

export function subcontractorBillFigures(rows: readonly DataRow[]): SubcontractorBillFigures {
  const pending = rows.filter((row) => ['Pending', 'In Progress'].includes(word(row.values.status)));
  return { pending: pending.length, pendingAmount: sum(pending, 'net_payable') };
}

/* ── Bank guarantees and letters of credit ───────────────────────────────────────────────────── */

export interface GuaranteeFigures {
  running: number;
  amount: number;
  margin: number;
  fdMargin: number;
  expired: number;
  soon: number;
  next: NextDate | null;
  purposes: Line[];
  requests: number;
  requested: number;
}

export function guaranteeFigures(rows: readonly DataRow[]): GuaranteeFigures {
  const running = rows.filter((row) => row.values.running === true);
  // A request turned down or withdrawn is not one still to come.
  const requests = rows.filter((row) => word(row.values.kind) === 'Request' && !/reject|cancel|withdraw|closed/i.test(word(row.values.status)));
  return {
    running: running.length, amount: sum(running, 'amount'), margin: sum(running, 'margin'), fdMargin: sum(running, 'fd_margin'),
    expired: running.filter((row) => isPast(row)).length, soon: running.filter((row) => isSoon(row)).length, next: nextOf(running, 'expiry', 'purpose'),
    purposes: linesBy(running, 'purpose', 'amount', 'Purpose not given'), requests: requests.length, requested: sum(requests, 'amount'),
  };
}

export interface CreditFigures {
  running: number;
  amount: number;
  outstanding: number;
  overdue: number;
  /** Outstanding on the overdue ones alone. */
  overdueAmount: number;
  next: NextDate | null;
}

export function creditFigures(rows: readonly DataRow[]): CreditFigures {
  const running = rows.filter((row) => word(row.values.kind) === 'Issued' && !/closed|cancel/i.test(word(row.values.status)));
  const overdue = running.filter((row) => isPast(row));
  return { running: running.length, amount: sum(running, 'amount'), outstanding: sum(running, 'outstanding'), overdue: overdue.length, overdueAmount: sum(overdue, 'outstanding'), next: nextOf(running, 'payment_due', 'vendor') };
}

/* ── Insurance and licences ──────────────────────────────────────────────────────────────────── */

export interface CoverFigures {
  inForce: number;
  sumInsured: number;
  premium: number;
  expired: number;
  soon: number;
  next: NextDate | null;
}

export function policyFigures(rows: readonly DataRow[]): CoverFigures {
  const inForce = rows.filter((row) => ['Active', 'Expiring'].includes(word(row.values.status)));
  return {
    inForce: inForce.length, sumInsured: sum(inForce, 'sum_insured'), premium: sum(inForce, 'premium'), expired: rows.filter((row) => word(row.values.status) === 'Expired').length,
    soon: inForce.filter((row) => isSoon(row)).length, next: nextOf(inForce, 'insured_until', 'category'),
  };
}

export interface LicenceFigures {
  inForce: number;
  expired: number;
  /** Inside the renewal window or past it, with no renewal applied for in time. */
  toRenew: number;
  next: NextDate | null;
}

export function licenceFigures(rows: readonly DataRow[]): LicenceFigures {
  const inForce = rows.filter((row) => ['Active', 'No Expiry', 'Renewal Due', 'Renewal Applied'].includes(word(row.values.status)));
  return { inForce: inForce.length, expired: rows.filter((row) => word(row.values.status) === 'Expired').length, toRenew: rows.filter((row) => row.values.needs_renewal === true).length, next: nextOf(inForce, 'valid_until', 'licence_type') };
}

/* ── Vehicles ────────────────────────────────────────────────────────────────────────────────── */

const GONE = /^(sold|scrapped)$/i;

export interface VehicleFigures {
  total: number;
  active: number;
  maintenance: number;
  onTrip: number;
  types: Line[];
}

export function vehicleFigures(rows: readonly DataRow[]): VehicleFigures {
  const held = rows.filter((row) => !GONE.test(word(row.values.status)));
  const active = held.filter((row) => /^(active|rented)$/i.test(word(row.values.status)));
  return {
    total: held.length, active: active.length, maintenance: held.filter((row) => /maintenance/i.test(word(row.values.status))).length,
    onTrip: active.filter((row) => /^on trip$/i.test(word(row.values.running))).length, types: linesBy(held, 'type', null, 'Type not given'),
  };
}

export interface PaperFigures {
  expired: number;
  soon: number;
  missing: number;
  /** The insurance of the vehicles, out of the papers above. Null for somebody who may see other papers and not this one. */
  insured: number | null;
  uninsured: number | null;
}

export function paperFigures(rows: readonly DataRow[], seesInsurance = true): PaperFigures {
  const count = (status: string) => rows.filter((row) => word(row.values.status) === status).length;
  const insurance = rows.filter((row) => word(row.values.kind) === 'Insurance');
  return {
    expired: count('Expired'), soon: count('Due soon'), missing: count('Missing'), insured: seesInsurance ? insurance.filter((row) => ['Valid', 'Due soon'].includes(word(row.values.status))).length : null,
    uninsured: seesInsurance ? insurance.filter((row) => ['Expired', 'Missing'].includes(word(row.values.status))).length : null,
  };
}

export interface TripFigures {
  now: number;
  month: number;
  km: number;
  cost: number;
}

export function tripFigures(rows: readonly DataRow[], today: string): TripFigures {
  const month = rows.filter((row) => word(row.values.date).startsWith(today.slice(0, 7)) && word(row.values.status) !== 'Cancelled');
  return { now: rows.filter((row) => ['Running', 'Paused'].includes(word(row.values.status))).length, month: month.length, km: sum(month, 'km'), cost: sum(month, 'cost') };
}

/* ── People ──────────────────────────────────────────────────────────────────────────────────── */

export interface StaffFigures {
  working: number;
  departments: Line[];
}

export function staffFigures(rows: readonly DataRow[]): StaffFigures {
  const working = rows.filter((row) => word(row.values.standing) === 'Working');
  return { working: working.length, departments: linesBy(working, 'department', null, 'Department not given') };
}

export interface SiteLabourFigures {
  /** The last day a site report recorded people. */
  date: string;
  people: number;
}

export function siteLabourFigures(rows: readonly DataRow[]): SiteLabourFigures | null {
  const counted = rows.filter((row) => no(row.values.people) > 0 && word(row.values.date));
  const date = counted.map((row) => word(row.values.date)).sort().at(-1);
  if (!date) return null;
  // The same day can be on both registers (Daily Progress and Site progress): one of them is counted.
  const day = counted.filter((row) => word(row.values.date) === date);
  const perRegister = linesBy(day, 'register', 'people', '');
  return { date, people: Math.max(...perRegister.map((line) => line.amount)) };
}

export interface VacancyFigures {
  positions: number;
  requirements: number;
}

export function vacancyFigures(rows: readonly DataRow[]): VacancyFigures {
  const open = rows.filter((row) => row.values.open === true);
  return { positions: sum(open, 'to_fill'), requirements: open.length };
}

/* ── Risks, issues, quality and safety ───────────────────────────────────────────────────────── */

export interface ControlFigures {
  kinds: { kind: string; open: number; overdue: number }[];
  nextMilestone: NextDate | null;
  lateMilestones: number;
}

export function controlFigures(rows: readonly DataRow[]): ControlFigures {
  const open = rows.filter((row) => row.values.open === true);
  const milestones = open.filter((row) => word(row.values.kind) === 'Milestone');
  const kinds = [...new Set(rows.map((row) => word(row.values.kind)))].filter((kind) => kind && kind !== 'Milestone');
  return {
    kinds: kinds.map((kind) => {
      const own = open.filter((row) => word(row.values.kind) === kind);
      return { kind, open: own.length, overdue: own.filter((row) => isPast(row)).length };
    }),
    nextMilestone: nextOf(milestones, 'due_date', 'title'), lateMilestones: milestones.filter((row) => isPast(row)).length,
  };
}

/* ── What the page is sent ───────────────────────────────────────────────────────────────────── */

/** One part of a section: its figures, or the right that shows them. */
export type Part<T> = { state: 'shown'; figures: T; /** Rows of the project this person may not see. */ leftOut: number } | { state: 'closed'; needs: string };

export interface OverviewSection {
  project: { id: string; name: string; code: string | null; site: string | null; status: string | null };
  /** From Project Management: null when the project is not there. */
  contract: Part<ContractFacts | null>;
  controls: Part<ControlFigures>;
  /** Its id in Project Management's own links; null when it is not there or not open to this person. */
  mappingId: string | null;
}

export interface ContractFacts {
  client: string | null;
  /** As typed on the project. The page shows it only where the BOQ has no value. */
  value: number | null;
  starts: string | null;
  ends: string | null;
  daysLeft: number | null;
  status: string | null;
  manager: string | null;
}

export interface ScopesSection {
  scopes: ScopeStatus[];
  /** Scopes this person has no right to, by name. */
  closed: string[];
  /** The whole BOQ, the lines outside the three scopes included. */
  boq: Part<BoqWorth>;
}

export interface BillingFigures {
  billed: number;
  taxable: number;
  received: number;
  outstanding: number;
  overdue: number;
  retentionHeld: number;
  retentionOverdue: number;
  awaitingCertification: number;
  unraised: { count: number; net: number };
  collectedThisMonth: number;
  months: { month: string; billed: number; received: number }[];
  categories: { key: string; label: string; amount: number }[];
  ageing: { label: string; amount: number; count: number }[];
  /** The date the ages are counted from, as Bill Tracking's Settings have it. */
  ageingBasis: string;
}

export interface BillingSection {
  billing: Part<BillingFigures>;
}

export interface SpendSection {
  spend: Part<SpendFigures>;
  site: Part<SiteAccountFigures | null>;
}

export interface RoiSection {
  /** Null, with `leftOut` saying how many, where some requisitions are not open to this person: a part of the spending would show a better return than there is. */
  roi: Part<RoiFigures | null>;
}

export interface OrdersSection {
  orders: Part<OrderFigures>;
  workOrders: Part<WorkOrderFigures>;
  bills: Part<SubcontractorBillFigures>;
}

export interface GuaranteesSection {
  guarantees: Part<GuaranteeFigures>;
  credits: Part<CreditFigures>;
}

export interface InsuranceSection {
  policies: Part<CoverFigures>;
  licences: Part<LicenceFigures>;
}

export interface VehiclesSection {
  vehicles: Part<VehicleFigures>;
  papers: Part<PaperFigures>;
  trips: Part<TripFigures>;
}

export interface PeopleSection {
  staff: Part<StaffFigures>;
  /** How the employees were found: no greytHR value means this project, one is linked to it, or only the name matched. */
  match: 'none' | 'linked' | 'name';
  labour: Part<SiteLabourFigures | null>;
  vacancies: Part<VacancyFigures>;
}

export interface DashboardSections {
  overview: OverviewSection;
  scopes: ScopesSection;
  billing: BillingSection;
  spend: SpendSection;
  roi: RoiSection;
  orders: OrdersSection;
  guarantees: GuaranteesSection;
  insurance: InsuranceSection;
  vehicles: VehiclesSection;
  people: PeopleSection;
}

export type SectionName = keyof DashboardSections;
export const SECTION_NAMES: readonly SectionName[] = ['overview', 'scopes', 'billing', 'spend', 'roi', 'orders', 'guarantees', 'insurance', 'vehicles', 'people'];

/** The sections in words, for saying which could not be read. */
export const SECTION_TITLE: Record<SectionName, string> = {
  overview: 'Project facts', scopes: 'Work status', billing: 'Billing', spend: 'Spending', roi: 'ROI', orders: 'Orders', guarantees: 'Bank guarantees', insurance: 'Insurance', vehicles: 'Vehicles', people: 'People',
};

export interface ProjectChoice {
  id: string;
  name: string;
  code: string | null;
  active: boolean;
}

/** A part's figures, when they are shown. */
export const shown = <T>(part: Part<T> | undefined): T | null => (part?.state === 'shown' ? part.figures : null);

export interface ProjectReturn {
  /** Received less spent, and less the interest where it is counted. */
  net: number;
  /** `net` as a percentage of what the settings measure it against. Null while that is nought: there is nothing to measure it against. */
  roiPct: number | null;
  /** What it is a percentage of, in words; and what is said in its place while that is nought. */
  measuredOn: string;
  noReturn: string;
  /** The interest taken off. Null where it is not. */
  interest: number | null;
  /** Interest may be due and is not in the figure: ROI is not open to this person, could not be read, or is set to show before interest here. */
  isBeforeInterest: boolean;
  /** Some of the money was at an account with no rate on record, so the interest is less than it should be. */
  isShort: boolean;
}

/**
 * The return so far: what has been received from the client, net of what the client deducted, against
 * what has been spent (the user's rule, 2026-12-31), less the interest on the bank's Cash Credit money
 * in it as the ROI page works it out. Null unless both sides are known in full, because a part of the
 * spending would show a better return than there is.
 */
export function projectReturn(billing: BillingSection | null | undefined, spend: SpendSection | null | undefined, roi: RoiSection | null | undefined): ProjectReturn | null {
  const bills = shown(billing?.billing);
  const spending = shown(spend?.spend);
  if (!bills || !spending || (spend?.spend.state === 'shown' && spend.spend.leftOut > 0)) return null;
  const its = shown(roi?.roi);
  const { against, flowBy } = its?.rules ?? { against: 'spent' as const, flowBy: 'highest' as const };
  const hasInterest = Boolean(its?.onDashboard && its.statement.isCharged);
  const words = { measuredOn: againstWords({ against, flowBy }, hasInterest), noReturn: noReturnText(against) };
  if (its && hasInterest) {
    const { after, roiAfter, interest, unrated } = its.statement;
    return { net: after, roiPct: roiAfter, ...words, interest, isBeforeInterest: false, isShort: unrated.length > 0 };
  }
  const net = Math.round((bills.received - spending.paid) * 100) / 100;
  return { net, roiPct: its ? its.statement.roiBefore : spending.paid > 0 ? Math.round((net / spending.paid) * 1000) / 10 : null, ...words, interest: null, isBeforeInterest: !its || its.statement.isCharged, isShort: false };
}

export interface ContractWorth {
  value: number | null;
  /** Where it is from: the sum of the BOQ, or the amount typed on the project. Null when neither is known. */
  source: 'boq' | 'typed' | null;
  other: number;
  unpriced: number;
}

/**
 * The contract value is the sum of the whole BOQ (the user's rule, 2026-12-30). What was typed on the
 * project stands in only where the BOQ is known to have no value, and never where it is closed.
 */
export function contractWorth(scopes: ScopesSection | null, overview: OverviewSection | null): ContractWorth {
  const boq = shown(scopes?.boq);
  if (boq && boq.value > 0) return { value: boq.value, source: 'boq', other: boq.other, unpriced: boq.unpriced };
  const typed = boq ? shown(overview?.contract)?.value || null : null;
  return { value: typed, source: typed === null ? null : 'typed', other: 0, unpriced: 0 };
}
