/**
 * The Daily Requisition Reports hub's figures: the totals across its range, and for each report's
 * card the one figure (and the small chart) worth reading before opening it — worked out from the
 * requisitions themselves, the same way the reports do.
 *
 * Pure and importless, so `node --experimental-strip-types --test` loads it directly
 * (tests/daily-requisition-report-hub.test.mjs). The page maps each requisition to a `HubRow` first:
 * its reception date as a local yyyy-MM-dd, paid and still-due through paidOf / balanceOf
 * (src/lib/requisition-progress.ts), and where it waits in the workflow (pipelineKeyOf).
 */

export interface HubRow {
  /** Reception date, yyyy-MM-dd; '' when it has none. */
  dateKey: string;
  status: string;
  gross: number;
  net: number;
  paid: number;
  balance: number;
  igst: number;
  cgst: number;
  sgst: number;
  tds: number;
  retention: number;
  other: number;
  departmentId: string;
  projectId: string;
  party: string;
  /** Where it waits in the workflow (src/lib/daily-requisition-flow.ts pipelineKeyOf) while open; null once paid or cancelled. */
  stage: string | null;
}

export interface HubGroup {
  key: string;
  count: number;
  net: number;
  outstanding: number;
}

export interface HubMoney {
  gross: number;
  net: number;
  gst: number;
  tds: number;
  retention: number;
  other: number;
}

export interface HubFigures {
  /** In the range, cancelled ones left out. */
  totals: { count: number; net: number; paid: number; outstanding: number; open: number; overBacklog: number; overBacklogBalance: number };
  /** Received this calendar month, whatever the range. */
  thisMonthCount: number;
  /** What is open in the range, at each place in the workflow, in the order given. */
  pipeline: Array<{ key: string; count: number; balance: number }>;
  /** Net received each of the last 12 months (by reception date), oldest first — whatever the range. */
  monthly: Array<{ key: string; label: string; net: number }>;
  /** Net received this month up to today, and on the same days of last month — whatever the range. */
  toDate: { net: number; previousNet: number; previousLabel: string };
  /** Everything open now, by how long it has waited since its reception date — whatever the range. */
  ageing: Array<{ label: string; count: number; balance: number }>;
  money: HubMoney;
  /** The same for the verified ones (`SETTLED_STATUSES`), as the Financial Breakdown counts them. */
  settled: HubMoney;
  departments: HubGroup[];
  projects: HubGroup[];
  parties: HubGroup[];
  tax: { igst: number; cgst: number; sgst: number; tds: number; bills: number };
}

/** Open past this many days is backlog: the last ageing bucket. */
export const HUB_BACKLOG_DAYS = 180;

/**
 * How long an open requisition has waited since its reception date — the one bracket list, used by
 * the hub's card, the Ageing report and (with its own labels) the module's dashboard.
 */
export const HUB_AGEING = [
  { label: '0–15', min: 0, max: 15 },
  { label: '16–60', min: 16, max: 60 },
  { label: '61–180', min: 61, max: 180 },
  { label: '180+', min: 181, max: null },
] as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const isKey = (key: string) => /^\d{4}-\d{2}-\d{2}$/.test(key);
const dayNumber = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};
const isOpen = (status: string) => status !== 'Paid' && status !== 'Cancelled';

/** A cancelled requisition pays nothing: it is left out of every total, on screen and exported. */
export const isCancelled = (status: string | null | undefined): boolean => (status || '').trim() === 'Cancelled';

/**
 * Verified and on: GST and TDS are settled, and the requisition is payable, part paid or paid. What
 * the Financial Breakdown covers, and the hub's card for it.
 */
export const SETTLED_STATUSES: readonly string[] = ['Verified', 'Received for Payment', 'Partially Paid', 'Paid'];

/** Whole days from a reception date to today; null without a date, 0 for one dated ahead. */
export function ageInDays(dateKey: string, todayKey: string): number | null {
  return isKey(dateKey) ? Math.max(0, dayNumber(todayKey) - dayNumber(dateKey)) : null;
}

/** Which of `HUB_AGEING` an age falls in. */
export const ageingBucketOf = (age: number): number => HUB_AGEING.findIndex((b) => age >= b.min && (b.max === null || age <= b.max));

/* ── the hub's range, carried to the report it opens ─────────────────────── */

/** The range as a report's address carries it: `?period=all`, or `?from=…&to=…` (either end may be left out). */
export function reportRangeQuery(range: { from: string; to: string }): string {
  const params = [
    ...(isKey(range.from) ? [`from=${range.from}`] : []),
    ...(isKey(range.to) ? [`to=${range.to}`] : []),
  ];
  return `?${params.length ? params.join('&') : 'period=all'}`;
}

/** The range an address carries, or null when it carries none and the report opens on its own. */
export function readReportRange(get: (name: string) => string | null): { from: string; to: string } | null {
  if (get('period') === 'all') return { from: '', to: '' };
  const from = get('from') ?? '';
  const to = get('to') ?? '';
  const range = { from: isKey(from) ? from : '', to: isKey(to) ? to : '' };
  return range.from || range.to ? range : null;
}

/* ── this month so far, against the same days of last month ──────────────── */

export interface MonthToDate {
  current: { from: string; to: string };
  previous: { from: string; to: string };
  /** The days compared with, "1–24 Nov". */
  previousLabel: string;
}

/**
 * This month up to today, and the same days of last month: a month that has run for four days is
 * not compared with a whole one. A shorter last month ends on its own last day, and on this month's
 * last day the whole of last month counts.
 */
export function monthToDate(todayKey: string): MonthToDate {
  const [y, m, d] = todayKey.split('-').map(Number);
  const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const lastDay = daysIn(py, pm);
  const until = d >= daysIn(y, m) ? lastDay : Math.min(d, lastDay);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    current: { from: `${y}-${pad(m)}-01`, to: todayKey },
    previous: { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(until)}` },
    previousLabel: until === 1 ? `1 ${MONTHS[pm - 1]}` : `1–${until} ${MONTHS[pm - 1]}`,
  };
}

/** The change from `previous` to `current` in percent; null when there was nothing to compare with. */
export const changePct = (current: number, previous: number): number | null => (previous > 0 ? ((current - previous) / previous) * 100 : null);

/** The 12 months ending with today's, oldest first. */
function last12(todayKey: string): Array<{ key: string; label: string }> {
  const [y, m] = todayKey.split('-').map(Number);
  const out: Array<{ key: string; label: string }> = [];
  for (let back = 11; back >= 0; back -= 1) {
    const index = y * 12 + (m - 1) - back;
    const year = Math.floor(index / 12);
    const month = index % 12;
    out.push({ key: `${year}-${String(month + 1).padStart(2, '0')}`, label: `${MONTHS[month]} ${String(year).slice(2)}` });
  }
  return out;
}

function addGroup(map: Map<string, HubGroup>, key: string, row: HubRow) {
  const group = map.get(key) ?? { key, count: 0, net: 0, outstanding: 0 };
  group.count += 1;
  group.net = round2(group.net + row.net);
  group.outstanding = round2(group.outstanding + row.balance);
  map.set(key, group);
}

export function hubFigures(
  rows: readonly HubRow[],
  options: { todayKey: string; range: { from: string; to: string }; stages: readonly string[] },
): HubFigures {
  const { todayKey, range } = options;
  const inRange = (key: string) => (!range.from && !range.to) || (isKey(key) && (!range.from || key >= range.from) && (!range.to || key <= range.to));
  const thisMonth = todayKey.slice(0, 7);
  const months = last12(todayKey);
  const monthIndex = new Map(months.map((month, index) => [month.key, index]));
  const compare = monthToDate(todayKey);

  const figures: HubFigures = {
    totals: { count: 0, net: 0, paid: 0, outstanding: 0, open: 0, overBacklog: 0, overBacklogBalance: 0 },
    thisMonthCount: 0,
    pipeline: options.stages.map((key) => ({ key, count: 0, balance: 0 })),
    monthly: months.map((month) => ({ ...month, net: 0 })),
    toDate: { net: 0, previousNet: 0, previousLabel: compare.previousLabel },
    ageing: HUB_AGEING.map((bucket) => ({ label: bucket.label, count: 0, balance: 0 })),
    money: { gross: 0, net: 0, gst: 0, tds: 0, retention: 0, other: 0 },
    settled: { gross: 0, net: 0, gst: 0, tds: 0, retention: 0, other: 0 },
    departments: [],
    projects: [],
    parties: [],
    tax: { igst: 0, cgst: 0, sgst: 0, tds: 0, bills: 0 },
  };
  const pipeline = new Map(figures.pipeline.map((slot) => [slot.key, slot]));
  const departments = new Map<string, HubGroup>();
  const projects = new Map<string, HubGroup>();
  const parties = new Map<string, HubGroup>();

  for (const row of rows) {
    const status = (row.status || 'Pending').trim();
    if (isCancelled(status)) continue;
    const dated = isKey(row.dateKey);
    const age = ageInDays(row.dateKey, todayKey);
    const open = isOpen(status);

    // Whatever the range: this month's count, the 12 months, and the age of everything open now.
    if (dated && row.dateKey.slice(0, 7) === thisMonth) figures.thisMonthCount += 1;
    const month = dated ? monthIndex.get(row.dateKey.slice(0, 7)) : undefined;
    if (month !== undefined) figures.monthly[month].net = round2(figures.monthly[month].net + row.net);
    if (dated && row.dateKey >= compare.current.from && row.dateKey <= compare.current.to) figures.toDate.net = round2(figures.toDate.net + row.net);
    if (dated && row.dateKey >= compare.previous.from && row.dateKey <= compare.previous.to) figures.toDate.previousNet = round2(figures.toDate.previousNet + row.net);
    if (open && age !== null) {
      const bucket = ageingBucketOf(age);
      figures.ageing[bucket].count += 1;
      figures.ageing[bucket].balance = round2(figures.ageing[bucket].balance + row.balance);
    }

    if (!inRange(row.dateKey)) continue;
    const t = figures.totals;
    t.count += 1;
    t.net = round2(t.net + row.net);
    t.paid = round2(t.paid + row.paid);
    t.outstanding = round2(t.outstanding + row.balance);
    if (open) {
      t.open += 1;
      if (age !== null && age > HUB_BACKLOG_DAYS) {
        t.overBacklog += 1;
        t.overBacklogBalance = round2(t.overBacklogBalance + row.balance);
      }
      if (row.stage) {
        let slot = pipeline.get(row.stage);
        if (!slot) {
          slot = { key: row.stage, count: 0, balance: 0 };
          pipeline.set(row.stage, slot);
          figures.pipeline.push(slot);
        }
        slot.count += 1;
        slot.balance = round2(slot.balance + row.balance);
      }
    }

    const gst = round2(row.igst + row.cgst + row.sgst);
    for (const m of SETTLED_STATUSES.includes(status) ? [figures.money, figures.settled] : [figures.money]) {
      m.gross = round2(m.gross + row.gross);
      m.net = round2(m.net + row.net);
      m.gst = round2(m.gst + gst);
      m.tds = round2(m.tds + row.tds);
      m.retention = round2(m.retention + row.retention);
      m.other = round2(m.other + row.other);
    }

    const x = figures.tax;
    x.igst = round2(x.igst + row.igst);
    x.cgst = round2(x.cgst + row.cgst);
    x.sgst = round2(x.sgst + row.sgst);
    x.tds = round2(x.tds + row.tds);
    if (gst > 0 || row.tds > 0) x.bills += 1;

    addGroup(departments, row.departmentId || '', row);
    addGroup(projects, row.projectId || '', row);
    addGroup(parties, row.party.trim() || '—', row);
  }

  figures.departments = [...departments.values()].sort((a, b) => b.net - a.net || b.count - a.count);
  figures.projects = [...projects.values()].sort((a, b) => b.outstanding - a.outstanding || b.net - a.net);
  figures.parties = [...parties.values()].sort((a, b) => b.net - a.net || b.count - a.count);
  return figures;
}
