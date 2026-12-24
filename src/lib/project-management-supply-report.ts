/**
 * The Supply reports as tables: which order lines the filters leave, what each report says about
 * them, and how the same tables reach the screen, the printer and the Excel file.
 *
 * The figures are `project-management-supply-analytics.ts`'s. Two rules are kept here. A figure that
 * needs a register nobody could read is blank, never zero. And a column is described once, so it
 * cannot say one thing on screen and another in the file.
 *
 * Pure (no Firebase, no React), so it runs under `node --test`.
 */

import { formatIsoDate } from "./iso-date.ts";
import type { PrintColumn, PrintMeta, PrintReport } from "./print-table-report.ts";
import {
  EXCEL_DATE,
  EXCEL_QTY,
  cleanText,
  excelDay,
  plural,
  round3,
} from "./project-management-mc-register.ts";
import { shortMoney } from "./project-management-po-register.ts";
import {
  SUPPLY_CHAIN_GATES,
  SUPPLY_GATE_NAMES,
  SUPPLY_GATE_OWNER,
  SUPPLY_STALLED_DAYS,
  buildSupplyBottlenecks,
  buildSupplyCycleTimes,
  buildSupplyExceptions,
  buildSupplyFunnel,
  buildSupplyHeadline,
  buildSupplyVendorScores,
  isSupplyLineOverdue,
  slowestSupplyStep,
  supplyGateAbove,
  supplyVendorKey,
  supplyVendorName,
  supplyWaitingQty,
  trustedSupplyExceptions,
  type SupplyChainGate,
  type SupplyChainLine,
  type SupplyException,
} from "./project-management-supply-analytics.ts";
import type { SupplyFigure } from "./project-management-supply-chain-lines.ts";
import { supplyPoLineKey } from "./project-management-supply-ledger.ts";
import {
  filtersFromQuery,
  queryWithFilters,
  type SupplyOption,
} from "./project-management-supply-register.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import type { ExcelSheet } from "./report-excel.ts";

export const SUPPLY_REPORTS = [
  { key: "pipeline", label: "Pipeline" },
  { key: "stuck", label: "Where value is stuck" },
  { key: "cycle", label: "Cycle time" },
  { key: "vendors", label: "Vendor scorecard" },
  { key: "exceptions", label: "Exceptions" },
  { key: "lines", label: "Order lines" },
] as const;

export type SupplyReportKey = (typeof SUPPLY_REPORTS)[number]["key"];

/** The report an address asks for; the pipeline when it asks for none, or for one that is not there. */
export const parseSupplyReport = (value: string | null | undefined): SupplyReportKey =>
  SUPPLY_REPORTS.find((report) => report.key === value)?.key ?? "pipeline";

/** What the reports are worked out from. */
export interface SupplyReportInput {
  lines: readonly SupplyChainLine[];
  /** The registers that could not be read. */
  unread: ReadonlySet<SupplyFigure>;
  /** `YYYY-MM-DD` */
  today: string;
}

/** "PO/9" before "PO/10". */
const inOrder = (a: string, b: string): number =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00`);
const orderQty = (line: SupplyChainLine): number =>
  round3(Math.max(0, toNumber(line.orderedQty) - toNumber(line.cancelledQty)));
const orderValue = (line: SupplyChainLine): number =>
  Math.round(orderQty(line) * toNumber(line.rate) * 100) / 100;

/* ── What could be read ─────────────────────────────────────────────────────────────────────── */

/**
 * What has to have been read to say what waits at a gate: its own register, the one that hands down
 * to it, and the BOQ, which says whether an item skips inspection and MDCC.
 */
const WAITING_NEEDS: Record<SupplyChainGate, readonly SupplyFigure[]> = {
  ordered: [],
  mc: ["mc"],
  inspection: ["mc", "inspection", "boq"],
  mdcc: ["inspection", "mdcc", "boq"],
  di: ["mc", "mdcc", "di", "boq"],
  grn: ["di", "grn"],
  mvac: ["grn", "mvac"],
};

/** The value when everything it is worked out from was read, and null when something was not. */
const knownFrom =
  (unread: ReadonlySet<SupplyFigure>) =>
  <T>(value: T, ...needs: readonly SupplyFigure[]): T | null =>
    needs.some((figure) => unread.has(figure)) ? null : value;

/** What needs attention among these lines, leaving out what cannot be told for want of a register. */
export const supplyFlags = ({ lines, unread, today }: SupplyReportInput): SupplyException[] =>
  trustedSupplyExceptions(buildSupplyExceptions([...lines], { today: dayOf(today) }), unread);

/* ── Filters ────────────────────────────────────────────────────────────────────────────────── */

export interface SupplyReportFilters {
  search: string;
  /** A `supplyVendorKey`. */
  vendor: string;
  /** A purchase order's id. */
  po: string;
  /** The ends of a range of purchase order dates. */
  from: string;
  to: string;
  /** For the list of order lines: a gate, for what waits there, or the id of an exception. */
  about: string;
}

export const NO_SUPPLY_FILTERS: SupplyReportFilters = {
  search: "",
  vendor: "",
  po: "",
  from: "",
  to: "",
  about: "",
};

/** The lines a search, a vendor, an order and a date range leave. */
export function filterSupplyLines(
  lines: readonly SupplyChainLine[],
  { search, vendor, po, from, to }: SupplyReportFilters,
): SupplyChainLine[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // The two dates are the ends of a range, whichever was picked first.
  const [first, last] = from && to && from > to ? [to, from] : [from, to];
  return lines.filter((line) => {
    if (vendor && supplyVendorKey(line) !== vendor) return false;
    if (po && line.poId !== po) return false;
    const ordered = cleanText(line.poDate);
    if ((first && !(ordered >= first)) || (last && !(ordered && ordered <= last))) return false;
    if (!words.length) return true;
    const text = [line.poNumber, line.boqSlNo, line.itemDescription, line.vendorName]
      .map(cleanText)
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const isGate = (value: string): value is SupplyChainGate =>
  (SUPPLY_CHAIN_GATES as readonly string[]).includes(value);

/** Of these lines, the ones waiting at a gate, or the ones behind an exception. */
export function supplyLinesAbout(
  lines: readonly SupplyChainLine[],
  about: string,
  flags: readonly SupplyException[],
): SupplyChainLine[] {
  if (!about) return [...lines];
  if (isGate(about)) return lines.filter((line) => supplyWaitingQty(line, about) > 0);
  const flagged = new Set(flags.find((flag) => flag.id === about)?.lines);
  return lines.filter((line) => flagged.has(line));
}

export const SUPPLY_LINE_SORTS = [
  { key: "newest", label: "Newest order first" },
  { key: "value", label: "Highest value first" },
  { key: "due", label: "Earliest completion date first" },
] as const;

export type SupplyLineSort = (typeof SUPPLY_LINE_SORTS)[number]["key"];

/** What the page is asked for, which the address keeps. */
export interface SupplyReportAsked {
  view: SupplyReportKey;
  filters: SupplyReportFilters;
  sort: SupplyLineSort;
}

export const supplyReportAsked = (query: { get(name: string): string | null }): SupplyReportAsked => ({
  view: parseSupplyReport(query.get("view")),
  filters: filtersFromQuery(query, NO_SUPPLY_FILTERS),
  sort: SUPPLY_LINE_SORTS.find((entry) => entry.key === query.get("sort"))?.key ?? "newest",
});

export const supplyReportQuery = (query: string, { view, filters, sort }: SupplyReportAsked): string =>
  queryWithFilters(query, {
    ...filters,
    view: view === "pipeline" ? "" : view,
    sort: sort === "newest" ? "" : sort,
  });

/** The lines of one order stay together and in its own sequence unless the value is what is sorted on. */
export function sortSupplyLines(
  lines: readonly SupplyChainLine[],
  sort: SupplyLineSort,
): SupplyChainLine[] {
  const newest = (a: SupplyChainLine, b: SupplyChainLine) =>
    cleanText(b.poDate).localeCompare(cleanText(a.poDate)) ||
    inOrder(cleanText(b.poNumber), cleanText(a.poNumber));
  return [...lines].sort((a, b) => {
    if (sort === "value") return orderValue(b) - orderValue(a) || newest(a, b);
    if (sort === "due") {
      const [dueA, dueB] = [cleanText(a.poEndDate), cleanText(b.poEndDate)];
      // An order with no completion date goes last, not first.
      return Number(!dueA) - Number(!dueB) || dueA.localeCompare(dueB) || newest(a, b);
    }
    return newest(a, b);
  });
}

export interface SupplyReportOptions {
  vendors: SupplyOption[];
  purchaseOrders: SupplyOption[];
  /** The gates something waits at, as far as that is known. */
  waiting: SupplyOption[];
  flagged: SupplyOption[];
}

/** What there is to filter by. `flags` are the exceptions of these same lines. */
export function supplyReportOptions(
  { lines, unread }: Pick<SupplyReportInput, "lines" | "unread">,
  flags: readonly SupplyException[],
): SupplyReportOptions {
  const known = knownFrom(unread);
  const byLabel = (a: SupplyOption, b: SupplyOption) => inOrder(a.label, b.label);
  const vendors = new Map<string, SupplyChainLine[]>();
  const purchaseOrders = new Map<string, string>();
  for (const line of lines) {
    const key = supplyVendorKey(line);
    const own = vendors.get(key);
    if (own) own.push(line);
    else vendors.set(key, [line]);
    purchaseOrders.set(line.poId, cleanText(line.poNumber) || "No PO number");
  }
  return {
    vendors: [...vendors].map(([value, own]) => ({ value, label: supplyVendorName(value, own) })).sort(byLabel),
    purchaseOrders: [...purchaseOrders].map(([value, label]) => ({ value, label })).sort(byLabel),
    waiting: SUPPLY_CHAIN_GATES.filter(
      (gate) =>
        known(true, ...WAITING_NEEDS[gate]) && lines.some((line) => supplyWaitingQty(line, gate) > 0),
    ).map((gate) => ({ value: gate, label: SUPPLY_GATE_NAMES[gate] })),
    flagged: flags.map((flag) => ({ value: flag.id, label: flag.title })),
  };
}

/** The filters in force, in words, for a printed page and a file that are read without the screen. */
export function supplyFilterText(
  filters: SupplyReportFilters,
  options: SupplyReportOptions,
): PrintMeta[] {
  const named = (list: readonly SupplyOption[], value: string) =>
    list.find((option) => option.value === value)?.label ?? value;
  const [from, to] =
    filters.from && filters.to && filters.from > filters.to
      ? [filters.to, filters.from]
      : [filters.from, filters.to];
  const dates =
    from && to
      ? `${formatIsoDate(from)} to ${formatIsoDate(to)}`
      : from
        ? `From ${formatIsoDate(from)}`
        : to
          ? `Up to ${formatIsoDate(to)}`
          : "";
  const about = !filters.about
    ? ""
    : isGate(filters.about)
      ? `Waiting at ${SUPPLY_GATE_NAMES[filters.about]}`
      : named(options.flagged, filters.about);
  return [
    { label: "Order lines", value: about },
    { label: "Vendor", value: filters.vendor && named(options.vendors, filters.vendor) },
    { label: "Purchase order", value: filters.po && named(options.purchaseOrders, filters.po) },
    { label: "PO date", value: dates },
    { label: "Search", value: cleanText(filters.search) },
  ].filter((entry) => entry.value);
}

/* ── The figures over every report ──────────────────────────────────────────────────────────── */

export interface SupplyReportFigures {
  lineCount: number;
  vendorCount: number;
  orderedValue: number;
  acceptedValue: number | null;
  acceptedPct: number | null;
  openValue: number | null;
  awaitingValue: number | null;
  notAcceptedValue: number | null;
  /** From the order to the first receipt at site, on the lines that got there. */
  leadDays: number | null;
}

export function supplyReportFigures({
  lines,
  unread,
}: Pick<SupplyReportInput, "lines" | "unread">): SupplyReportFigures {
  const known = knownFrom(unread);
  const headline = buildSupplyHeadline([...lines]);
  return {
    lineCount: headline.lineCount,
    vendorCount: headline.vendorCount,
    orderedValue: headline.orderedValue,
    acceptedValue: known(headline.deliveredValue, "mvac"),
    acceptedPct: known(headline.deliveredPct, "mvac"),
    openValue: known(headline.openValue, "mvac"),
    awaitingValue: known(headline.inFlightValue, ...SUPPLY_CHAIN_GATES),
    notAcceptedValue: known(headline.reworkValue, "inspection", "mdcc", "di", "grn", "mvac"),
    leadDays: known(headline.medianLeadDays, "grn"),
  };
}

/** What to look at first. Nothing is claimed while a register is missing: the worst may be in it. */
export function supplyReportFindings({ lines, unread, today }: SupplyReportInput) {
  const findings: Array<{
    key: string;
    tone: "warning" | "info";
    title: string;
    detail: string;
    about?: SupplyChainGate;
  }> = [];
  if (unread.size) return findings;

  const worst = buildSupplyBottlenecks([...lines], dayOf(today)).reduce((most, entry) =>
    entry.stuckValue > most.stuckValue ? entry : most,
  );
  if (worst.stuckValue > 0) {
    const wait = worst.valueWeightedAgeDays;
    findings.push({
      key: "stuck",
      tone: "warning",
      title: `Most value is waiting at ${SUPPLY_GATE_NAMES[worst.gate]}`,
      detail: `${shortMoney(worst.stuckValue)} on ${plural(worst.stuckLineCount, "line")}${
        wait === null ? "" : `, ${plural(Math.round(wait), "day")} on average`
      }`,
      about: worst.gate,
    });
  }

  const slowest = slowestSupplyStep(buildSupplyCycleTimes([...lines]));
  if (slowest?.medianDays) {
    findings.push({
      key: "slowest",
      tone: "info",
      title: `Slowest step: ${slowest.label}`,
      detail: `Usually ${plural(slowest.medianDays, "day")}, from ${plural(slowest.sampleSize, "line")}`,
    });
  }
  return findings;
}

/* ── The tables ─────────────────────────────────────────────────────────────────────────────── */

/** Null is not known: a register could not be read, or nothing has happened yet to be measured. */
export type SupplyCell = string | number | null;

export type SupplyCellFormat = "text" | "count" | "quantity" | "money" | "rate" | "percent" | "date";

export interface SupplyReportColumn {
  key: string;
  header: string;
  format: SupplyCellFormat;
  /** Excel's, in characters. */
  width: number;
  /** Added up under the table. */
  isTotalled?: boolean;
  /** The Excel file has every column. Paper has less room than a screen, and a screen less than a file. */
  leftOff?: "paper" | "paper and screen";
}

export interface SupplyReportRow {
  id: string;
  cells: Readonly<Record<string, SupplyCell>>;
  /** The filter that lists the order lines behind the row, when there are any. */
  behind?: Partial<Pick<SupplyReportFilters, "about" | "vendor">>;
  /** An order line's order. */
  poId?: string;
  /** An order line past its completion date with nothing received. */
  isLate?: boolean;
}

export interface SupplyReportTable {
  key: SupplyReportKey;
  label: string;
  /** What one row is, for counting them. */
  noun: string;
  columns: readonly SupplyReportColumn[];
  rows: readonly SupplyReportRow[];
}

const column = (
  key: string,
  header: string,
  format: SupplyCellFormat,
  width: number,
  more: Pick<SupplyReportColumn, "isTotalled" | "leftOff"> = {},
): SupplyReportColumn => ({ key, header, format, width, ...more });

/** On an item that skips inspection and MDCC there is nothing to say for either. */
export const SUPPLY_NOT_NEEDED = "n/a";

const COLUMNS: Record<SupplyReportKey, readonly SupplyReportColumn[]> = {
  pipeline: [
    column("step", "Step", "text", 26),
    column("owner", "Waiting on", "text", 18),
    column("share", "Share of ordered value", "percent", 26),
    column("through", "Value through", "money", 19),
    column("lines", "Lines through", "count", 14),
    column("waiting", "Value waiting", "money", 19),
    column("awaiting", "Awaiting decision", "money", 24),
    column("notAccepted", "Not accepted", "money", 19),
  ],
  stuck: [
    column("step", "Step", "text", 26),
    column("owner", "Waiting on", "text", 18),
    column("lines", "Lines", "count", 9),
    column("waiting", "Value waiting", "money", 19, { isTotalled: true }),
    column("unraised", "Still to raise", "money", 19, { isTotalled: true }),
    column("awaiting", "Awaiting decision", "money", 24, { isTotalled: true }),
    column("oldest", "Oldest (days)", "count", 15),
    column("average", "Average (days)", "count", 16),
  ],
  cycle: [
    column("step", "Step", "text", 48),
    column("owner", "Waiting on", "text", 18),
    column("lines", "Lines measured", "count", 16),
    column("usual", "Usual (days)", "count", 14),
    column("most", "9 in 10 within (days)", "count", 22),
    column("longest", "Longest (days)", "count", 16),
  ],
  vendors: [
    column("vendor", "Vendor", "text", 42),
    column("lines", "Lines", "count", 9, { isTotalled: true }),
    column("ordered", "Ordered", "money", 19, { isTotalled: true }),
    column("accepted", "Accepted by client", "money", 24, { isTotalled: true }),
    column("acceptedPct", "Accepted", "percent", 14),
    column("notAcceptedPct", "Not accepted", "percent", 17),
    column("lead", "PO to site (days)", "count", 18),
    column("overdue", "Late lines", "count", 12, { isTotalled: true }),
    column("short", "Lines short", "count", 12, { isTotalled: true }),
    column("damaged", "Lines damaged", "count", 15, { isTotalled: true }),
    column("observations", "Open observations", "count", 19, { isTotalled: true }),
  ],
  exceptions: [
    column("severity", "Priority", "text", 12),
    column("title", "What", "text", 46),
    column("detail", "Why it is listed", "text", 76),
    column("lines", "Lines", "count", 9),
    column("value", "Value", "money", 19),
  ],
  lines: [
    column("po", "PO number", "text", 24),
    column("slNo", "SL No", "text", 10),
    column("item", "Item", "text", 52),
    column("vendor", "Vendor", "text", 36),
    column("unit", "Unit", "text", 9),
    column("ordered", "Ordered", "quantity", 13),
    column("mc", "MC cleared", "quantity", 13),
    column("inspection", "Inspected", "quantity", 13),
    column("mdcc", "MDCC", "quantity", 13),
    column("di", "Dispatched", "quantity", 13),
    column("grn", "Received", "quantity", 13),
    column("mvac", "MVAC", "quantity", 13),
    column("short", "Short", "quantity", 11, { leftOff: "paper" }),
    column("damaged", "Damaged", "quantity", 11, { leftOff: "paper" }),
    column("observations", "Open observations", "count", 19, { leftOff: "paper" }),
    column("rate", "Rate", "rate", 15, { leftOff: "paper and screen" }),
    column("value", "Order value", "money", 19, { isTotalled: true }),
    column("poDate", "PO date", "date", 13, { leftOff: "paper" }),
    column("due", "Completion date", "date", 17),
  ],
};

const NOUNS: Record<SupplyReportKey, string> = {
  pipeline: "step",
  stuck: "step",
  cycle: "step",
  vendors: "vendor",
  exceptions: "exception",
  lines: "order line",
};

/** One report on these lines, in the order they come in. */
export function buildSupplyReport(key: SupplyReportKey, input: SupplyReportInput): SupplyReportTable {
  return {
    key,
    label: SUPPLY_REPORTS.find((report) => report.key === key)!.label,
    noun: NOUNS[key],
    columns: COLUMNS[key],
    rows: ROWS[key](input),
  };
}

const ROWS: Record<SupplyReportKey, (input: SupplyReportInput) => SupplyReportRow[]> = {
  pipeline: ({ lines, unread }) => {
    const known = knownFrom(unread);
    return buildSupplyFunnel([...lines]).map((stage) => {
      const { gate } = stage;
      const isOrder = gate === "ordered";
      return {
        id: gate,
        cells: {
          step: stage.label,
          owner: stage.owner,
          share: known(stage.pctOfOrdered, gate),
          through: known(stage.value, gate),
          lines: known(stage.lineCount, gate),
          // Nothing comes before the order, and a turned-down clearance is not counted in quantity.
          waiting: isOrder ? null : known(stage.leakedValue, ...WAITING_NEEDS[gate]),
          awaiting: isOrder ? null : known(stage.inFlightValue, gate),
          notAccepted: isOrder || gate === "mc" ? null : known(stage.rejectedValue, gate),
        },
      };
    });
  },

  stuck: ({ lines, unread, today }) => {
    const known = knownFrom(unread);
    return buildSupplyBottlenecks([...lines], dayOf(today))
      .map((entry) => {
        const needs = WAITING_NEEDS[entry.gate];
        const isKnown = known(true, ...needs) === true;
        return {
          id: entry.gate,
          cells: {
            step: SUPPLY_GATE_NAMES[entry.gate],
            owner: SUPPLY_GATE_OWNER[entry.gate],
            lines: known(entry.stuckLineCount, ...needs),
            waiting: known(entry.stuckValue, ...needs),
            unraised: known(entry.unraisedValue, ...needs),
            awaiting: known(entry.inFlightValue, ...needs),
            oldest: known(entry.oldestDays, ...needs),
            average: known(entry.valueWeightedAgeDays, ...needs),
          },
          ...(isKnown && entry.stuckLineCount ? { behind: { about: entry.gate } } : {}),
        };
      })
      .sort((a, b) => (b.cells.waiting ?? -1) - (a.cells.waiting ?? -1));
  },

  cycle: ({ lines, unread }) => {
    const known = knownFrom(unread);
    return buildSupplyCycleTimes([...lines]).map((step) => ({
      id: `${step.from}-${step.to}`,
      cells: {
        step: step.label,
        owner: step.owner,
        lines: known(step.sampleSize, step.from, step.to),
        usual: known(step.medianDays, step.from, step.to),
        most: known(step.p90Days, step.from, step.to),
        longest: known(step.worstDays, step.from, step.to),
      },
    }));
  },

  vendors: ({ lines, unread, today }) => {
    const known = knownFrom(unread);
    return buildSupplyVendorScores([...lines], dayOf(today)).map((vendor) => ({
      id: vendor.vendorId,
      cells: {
        vendor: vendor.vendorName,
        lines: vendor.lineCount,
        ordered: vendor.orderedValue,
        accepted: known(vendor.deliveredValue, "mvac"),
        acceptedPct: known(vendor.deliveredPct, "mvac"),
        // Until something has been inspected or received there is nothing to take a share of.
        notAcceptedPct: known(vendor.presentedValue > 0 ? vendor.rejectionPct : null, "inspection", "grn"),
        lead: known(vendor.medianLeadDays, "grn"),
        overdue: known(vendor.overdueLineCount, "grn"),
        short: known(vendor.shortLineCount, "grn"),
        damaged: known(vendor.damagedLineCount, "grn"),
        observations: known(vendor.blockingObservationCount, "mdcc", "di", "grn", "mvac"),
      },
      behind: { vendor: vendor.vendorId },
    }));
  },

  exceptions: (input) =>
    supplyFlags(input).map((flag) => ({
      id: flag.id,
      cells: {
        severity: flag.severity === "critical" ? "Critical" : "Warning",
        title: flag.title,
        detail: flag.detail,
        lines: flag.lineCount,
        value: flag.value,
      },
      behind: { about: flag.id },
    })),

  lines: ({ lines, unread, today }) => {
    const known = knownFrom(unread);
    const now = dayOf(today);
    const vendorOf = (line: SupplyChainLine): string => {
      const key = supplyVendorKey(line);
      return (
        cleanText(line.vendorName) ||
        supplyVendorName(key, lines.filter((other) => supplyVendorKey(other) === key))
      );
    };
    const through = (line: SupplyChainLine, gate: SupplyChainGate): SupplyCell => {
      const qty = round3(toNumber(line.acceptedQtyByGate[gate]));
      return known(!qty && !supplyGateAbove(line, gate) ? SUPPLY_NOT_NEEDED : qty, gate);
    };
    return lines.map((line) => ({
      id: supplyPoLineKey(line.poId, line.poLineId),
      poId: line.poId,
      isLate: known(isSupplyLineOverdue(line, now), "grn") ?? false,
      cells: {
        po: cleanText(line.poNumber),
        slNo: known(cleanText(line.boqSlNo), "boq"),
        item: cleanText(line.itemDescription),
        vendor: vendorOf(line),
        unit: cleanText(line.unit),
        ordered: orderQty(line),
        mc: through(line, "mc"),
        inspection: through(line, "inspection"),
        mdcc: through(line, "mdcc"),
        di: through(line, "di"),
        grn: through(line, "grn"),
        mvac: through(line, "mvac"),
        short: known(round3(toNumber(line.shortQty)), "grn"),
        damaged: known(round3(toNumber(line.damagedQty)), "grn"),
        observations: known(toNumber(line.blockingObservationCount), "mdcc", "di", "grn", "mvac"),
        rate: toNumber(line.rate),
        value: orderValue(line),
        poDate: cleanText(line.poDate),
        due: cleanText(line.poEndDate),
      },
    }));
  },
};

const NOTES: Record<SupplyReportKey, { text: string; whenSomeSkip?: string }> = {
  pipeline: {
    text: "What has come through each step, at the purchase order rate. “Value waiting” has come through the step before and not this one. “Awaiting decision” is on a document nobody has decided yet.",
    whenSomeSkip: "Items that need no inspection skip Inspection and MDCC, so less comes through those two.",
  },
  stuck: {
    text: "What has come through the step before and not this one, at the purchase order rate, the highest value first. “Still to raise” is on no document yet. “Awaiting decision” is with the one named. In the average a line counts for its value.",
  },
  cycle: {
    text: "The days from a line’s first acceptance at one step to its first at the next, on the lines that have passed both. “Usual” is the middle one: half the lines took less. What has not passed yet is under “Where value is stuck”.",
    whenSomeSkip: "Items that need no inspection go straight from clearance to dispatch, a step of its own here.",
  },
  vendors: {
    text: "“Accepted by client” is what has passed MVAC. “Not accepted” is the share turned down at inspection and at the GRN, of what was put forward there. “PO to site” is the usual time from the order to its first receipt. A line is late when its completion date has passed and nothing has been received. The open observations are the critical and major ones.",
  },
  exceptions: {
    text: `What to chase: the critical first, then by value. A document is listed once it has waited ${SUPPLY_STALLED_DAYS} days, and is critical from ${2 * SUPPLY_STALLED_DAYS}.`,
  },
  lines: {
    text: "The quantity each step has accepted, in the line’s own unit. “Order value” is the quantity ordered, less what was cancelled, at the order’s rate.",
    whenSomeSkip: `“${SUPPLY_NOT_NEEDED}” is a step the item does not need.`,
  },
};

/** What a report measures: behind the (i) on screen, in small print on paper, and in the file. */
export function supplyReportNote(key: SupplyReportKey, lines: readonly SupplyChainLine[]): string {
  const { text, whenSomeSkip } = NOTES[key];
  return whenSomeSkip && lines.some((line) => line.directPath) ? `${text} ${whenSomeSkip}` : text;
}

/** What a report comes to, beside its title. */
export function supplyReportStats({
  key,
  rows,
}: SupplyReportTable): Array<{ label: string; value: string; tone?: "flag" }> {
  if (!rows.length) return [];
  if (key === "exceptions") {
    const critical = rows.filter((row) => row.cells.severity === "Critical").length;
    const warnings = rows.length - critical;
    return [
      { label: "critical", value: formatQuantity(critical), ...(critical ? { tone: "flag" as const } : {}) },
      { label: warnings === 1 ? "warning" : "warnings", value: formatQuantity(warnings) },
    ];
  }
  if (key === "cycle") {
    const usual = (row: SupplyReportRow) => Number(row.cells.usual ?? 0);
    const slowest = rows.reduce((most, row) => (usual(row) > usual(most) ? row : most));
    return usual(slowest) > 0
      ? [
          {
            label: `at the slowest step, ${slowest.cells.step}`,
            value: plural(usual(slowest), "day"),
            tone: "flag",
          },
        ]
      : [];
  }
  return [];
}

/** What a table's columns come to. One with a value that is not known has no total. */
export function supplyReportTotals({ columns, rows }: SupplyReportTable): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const { key, isTotalled } of columns) {
    if (!isTotalled || !rows.length) continue;
    const values = rows.map((row) => row.cells[key]);
    if (values.some((value) => typeof value !== "number")) continue;
    totals[key] = (values as number[]).reduce((sum, value) => sum + value, 0);
  }
  return totals;
}

/* ── Cells in words ─────────────────────────────────────────────────────────────────────────── */

const RUPEES = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const RATE = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function supplyCellText(value: SupplyCell, format: SupplyCellFormat): string {
  if (value === null || value === "") return "—";
  if (typeof value === "string") return format === "date" ? formatIsoDate(value) : value;
  switch (format) {
    case "money":
      return RUPEES.format(value);
    case "rate":
      return RATE.format(value);
    case "percent":
      return `${formatQuantity(value)}%`;
    default:
      return formatQuantity(value);
  }
}

export const isSupplyNumber = (format: SupplyCellFormat): boolean =>
  format !== "text" && format !== "date";

/* ── On paper and in Excel ──────────────────────────────────────────────────────────────────── */

export function supplyReportPrint(
  table: SupplyReportTable,
): Pick<PrintReport, "columns" | "rows" | "totals"> {
  const columns = table.columns.filter((entry) => !entry.leftOff);
  const totals = supplyReportTotals(table);
  return {
    columns: columns.map(
      ({ key, header, format }): PrintColumn => ({
        key,
        label: header,
        align: isSupplyNumber(format) ? "right" : "left",
      }),
    ),
    rows: table.rows.map((row) =>
      Object.fromEntries(columns.map(({ key, format }) => [key, supplyCellText(row.cells[key], format)])),
    ),
    ...(Object.keys(totals).length
      ? {
          totals: {
            [columns[0].key]: "Total",
            ...Object.fromEntries(
              columns
                .filter(({ key }) => key in totals)
                .map(({ key, format }) => [key, supplyCellText(totals[key], format)]),
            ),
          },
        }
      : {}),
  };
}

/** What Excel needs beside the number itself: how to show it, and the unit its heading leaves out. */
const EXCEL_FORMAT: Record<SupplyCellFormat, { numFmt?: string; unit?: string }> = {
  text: {},
  count: {},
  quantity: { numFmt: EXCEL_QTY },
  money: { numFmt: "#,##0.00", unit: "INR" },
  rate: { numFmt: "#,##0.00", unit: "INR" },
  percent: { unit: "%" },
  date: { numFmt: EXCEL_DATE },
};

/** Every report as a sheet, the open one first, and last what the file covers and what each measures. */
export function supplyReportSheets(
  open: SupplyReportKey,
  input: SupplyReportInput,
  about: readonly PrintMeta[],
): ExcelSheet[] {
  const keys = SUPPLY_REPORTS.map((report) => report.key);
  const sheets = [open, ...keys.filter((key) => key !== open)].map((key): ExcelSheet => {
    const { label, columns, rows } = buildSupplyReport(key, input);
    return {
      name: label,
      columns: columns.map(({ key: columnKey, header, format, width }) => {
        const { numFmt, unit } = EXCEL_FORMAT[format];
        return {
          header: unit ? `${header} (${unit})` : header,
          key: columnKey,
          width,
          ...(numFmt ? { numFmt } : {}),
        };
      }),
      rows: rows.map(({ cells }) =>
        Object.fromEntries(
          columns.map(({ key: columnKey, format }) => {
            const value = cells[columnKey];
            return [columnKey, format === "date" ? excelDay(String(value ?? "")) : value];
          }),
        ),
      ),
    };
  });
  return [
    ...sheets,
    {
      name: "About this file",
      columns: [
        { header: "What", key: "label", width: 26 },
        { header: "Value", key: "value", width: 80 },
      ],
      rows: [
        ...about.map(({ label, value }) => ({ label, value })),
        ...SUPPLY_REPORTS.map(({ key, label }) => ({ label, value: supplyReportNote(key, input.lines) })),
      ],
    },
  ];
}
