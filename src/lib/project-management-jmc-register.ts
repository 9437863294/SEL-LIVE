/**
 * JMC — the certificates line by line: what is left of a BOQ item to measure, what is wrong with a
 * certificate being raised, and the register's rows, filters and reports.
 *
 * Three quantities are kept apart everywhere, because the client pays on one of them only:
 *   - **executed** is what the site measured;
 *   - **certified** is what the client agreed to, and is the only one that uses up a BOQ item, as long
 *     as its certificate was not rejected or cancelled afterwards (Civil progress counts the same way);
 *   - **not certified yet** is executed on a certificate still on its way.
 * Metres and numbers are never added together: quantities are totalled by unit.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { jmcSlugify } from "./jmc-module.ts";
import {
  JMC_APPROVE_ACTIONS,
  analyseJmcRegister,
  jmcApprovalTimes,
  jmcApprovedSteps,
  jmcDate,
  jmcPlace,
  jmcQuantityCheck,
  jmcRaisedOn,
  jmcTotals,
  type JmcPlace,
  type JmcRegisterEntry,
  type JmcWorkflowStepLike,
} from "./project-management-jmc-dashboard.ts";
import { isWithinDays } from "./project-management-jmc-desk.ts";
import {
  parseQtyInput,
  qtyWithUnit,
  round3,
  sumByUnit,
  type UnitQty,
} from "./project-management-mc-register.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import { hasNobodyToAct, type AssignablePerson } from "./workflow-assign.ts";

type Loose = Record<string, unknown>;

const written = (value: unknown): string => String(value ?? "");
const text = (value: unknown): string => written(value).trim();

/** Numbers inside a serial number count as numbers: 2 comes before 10. */
const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const RUPEES = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** "₹12,34,567.50": to the paisa, for anything somebody checks or signs. */
export const jmcMoney = (value: number): string => RUPEES.format(Number.isFinite(value) ? value : 0);

/* ── The BOQ, as the form reads it ──────────────────────────────────────────────────────────── */

const bareHeading = (heading: string): string => heading.toLowerCase().replace(/\s+|\./g, "");

/** A BOQ field by its heading, however the sheet it came from wrote it: "BOQ SL No", "boq sl no.". */
function byHeading(item: Loose, headings: readonly string[]): unknown {
  for (const heading of headings) {
    const key = Object.keys(item).find((candidate) => bareHeading(candidate) === bareHeading(heading));
    if (key !== undefined) return item[key];
  }
  return undefined;
}

/** The first of these exact names the item has. */
const byName = (item: Loose, names: readonly string[]): unknown => {
  const name = names.find((candidate) => item[candidate] !== undefined);
  return name === undefined ? undefined : item[name];
};

function rateOf(item: Loose): number {
  const named = byHeading(item, ["UNIT PRICE", "Unit Rate", "Rate", "Basic Rate"]);
  if (named !== undefined) return toNumber(named);
  const key = Object.keys(item).find((name) => /rate/i.test(name) && !/total/i.test(name));
  return key ? toNumber(item[key]) : 0;
}

/** What a certified quantity is counted against: the same item in the same scopes. */
export const jmcLineKey = (scope1: unknown, scope2: unknown, slNo: unknown): string =>
  `${text(scope1).toLowerCase()}__${text(scope2).toLowerCase()}__${text(slNo)}`;

/** One line of a certificate as stored, with the field names the older screens wrote as well. */
export interface JmcLine {
  key: string;
  erpSlNo: string;
  boqSlNo: string;
  scope1: string;
  scope2: string;
  description: string;
  unit: string;
  rate: number;
  /** The BOQ quantity, and what was certified of it, when the certificate was raised. */
  boqQty: number;
  certifiedBefore: number;
  executedQty: number;
  /** Null until somebody has entered it: a line certified at nothing is a decision, a blank is not. */
  certifiedQty: number | null;
  /** What was executed, and what was certified, in money. */
  amount: number;
  certifiedAmount: number;
}

function readLine(item: Loose): JmcLine {
  const scope1 = text(item.scope1 ?? item["Scope 1"]);
  const scope2 = text(item.scope2 ?? item["Scope 2"]);
  const boqSlNo = text(
    item.boqSlNo ?? item["BOQ SL No"] ?? item["BOQ SL NO"] ?? item["SL No"] ?? item.SL,
  );
  const certified = item.certifiedQty ?? item["Certified Qty"];
  const { total, certified: certifiedAmount } = jmcTotals([item]);
  return {
    key: jmcLineKey(scope1, scope2, boqSlNo),
    erpSlNo: text(item.erpSlNo),
    boqSlNo,
    scope1,
    scope2,
    description: text(item.description),
    unit: text(item.unit),
    rate: toNumber(item.rate),
    boqQty: toNumber(item.boqQty),
    certifiedBefore: toNumber(item.totalCertifiedQty),
    executedQty: toNumber(item.executedQty),
    certifiedQty: text(certified) ? toNumber(certified) : null,
    amount: total,
    certifiedAmount,
  };
}

/** A certificate's lines; a document edited by hand can hold something that is not one. */
const itemsOf = (entry: JmcRegisterEntry): Loose[] =>
  (Array.isArray(entry.items) ? (entry.items as readonly unknown[]) : []).filter(
    (item): item is Loose => Boolean(item) && typeof item === "object",
  );

export const jmcLinesOf = (entry: JmcRegisterEntry): JmcLine[] => itemsOf(entry).map(readLine);

/** A BOQ item that can be measured, and how much of it is spoken for. */
export interface JmcBoqLine {
  /** The BOQ item's own id. */
  id: string;
  key: string;
  erpSlNo: string;
  boqSlNo: string;
  /** As the BOQ writes them, spaces and all: the number series is found by these. */
  scope1: string;
  scope2: string;
  category: string;
  description: string;
  unit: string;
  rate: number;
  boqQty: number;
  /** Certified so far, on every certificate of the project but the rejected ones. */
  certifiedQty: number;
  /** Executed on other certificates and not certified yet. */
  pendingQty: number;
  /** What is left to certify; null where the BOQ gives no quantity to measure against. */
  balanceQty: number | null;
  searchText: string;
}

/** The order a certificate's lines are kept and printed in: ERP number, then BOQ number. */
export const compareJmcLines = (
  a: { erpSlNo: string; boqSlNo: string },
  b: { erpSlNo: string; boqSlNo: string },
): number => COLLATOR.compare(a.erpSlNo, b.erpSlNo) || COLLATOR.compare(a.boqSlNo, b.boqSlNo);

function balanceOf(boqQty: number, certifiedQty: number): number | null {
  const check = jmcQuantityCheck({ executedQty: 0, boqQty, totalCertifiedQty: certifiedQty });
  return check.unchecked ? null : check.balance;
}

export function jmcBoqLines(
  boqItems: ReadonlyArray<{ id: string } & Loose>,
  entries: readonly JmcRegisterEntry[],
): JmcBoqLine[] {
  const certified = new Map<string, number>();
  const pending = new Map<string, number>();
  const add = (map: Map<string, number>, key: string, qty: number) => map.set(key, (map.get(key) ?? 0) + qty);
  for (const entry of entries) {
    // Rejected or cancelled: its work is measured again on a new certificate.
    if (jmcPlace(entry, []).kind === "rejected") continue;
    for (const line of jmcLinesOf(entry)) {
      if (!line.boqSlNo) continue;
      if (line.certifiedQty !== null) add(certified, line.key, line.certifiedQty);
      else add(pending, line.key, line.executedQty);
    }
  }

  return boqItems
    .map((item): JmcBoqLine => {
      const scope1 = written(byHeading(item, ["Scope 1"]));
      const scope2 = written(byHeading(item, ["Scope 2"]));
      const boqSlNo = written(byHeading(item, ["BOQ SL No", "SL. No.", "SL"]));
      const erpSlNo = written(byHeading(item, ["ERP SL NO"]));
      const key = jmcLineKey(scope1, scope2, boqSlNo);
      const description = written(byName(item, ["Description", "description", "Item Description"]));
      const boqQty = toNumber(byName(item, ["QTY", "Qty", "Quantity"]));
      const certifiedQty = certified.get(key) ?? 0;
      return {
        id: item.id,
        key,
        erpSlNo,
        boqSlNo,
        scope1,
        scope2,
        category: text(byHeading(item, ["Category 1"])),
        description,
        unit: written(byName(item, ["Unit", "UNIT", "UOM"])),
        rate: rateOf(item),
        boqQty,
        certifiedQty,
        pendingQty: pending.get(key) ?? 0,
        balanceQty: balanceOf(boqQty, certifiedQty),
        searchText: `${erpSlNo} ${boqSlNo} ${description} ${scope1} ${scope2}`.toLowerCase(),
      };
    })
    .sort(compareJmcLines);
}

/** Why an item cannot be put on the certificate, or "". */
export function jmcLineRefusal(line: JmcBoqLine, onForm: ReadonlySet<string>): string {
  if (onForm.has(line.id)) return "Already on this JMC";
  if (!line.boqSlNo.trim()) return "It has no BOQ SL No, so what is certified of it could not be counted";
  return "";
}

/** What to know before putting it on: it goes, but nothing more can be measured on it. */
export const jmcLineCaution = (line: JmcBoqLine): string =>
  line.balanceQty === 0 ? "Fully certified. Only 0 can be entered." : "";

export type JmcLineView = "available" | "unavailable" | "all";

export interface JmcLineFilter {
  search: string;
  /** `jmcScopeKey` of a line, or "" for every scope. */
  scope: string;
  /** Category 1, or "". */
  category: string;
  view: JmcLineView;
}

type Scoped = Pick<JmcBoqLine, "scope1" | "scope2">;

export const jmcScopeKey = (line: Scoped): string =>
  `${text(line.scope2).toLowerCase()}|${text(line.scope1).toLowerCase()}`;

/** "Switchyard, Civil": the pair a JMC series is numbered by. */
export const jmcScopeText = (line: Scoped): string =>
  [text(line.scope2), text(line.scope1)].filter(Boolean).join(", ") || "No scope";

export function jmcScopeChoices(lines: readonly Scoped[]): Array<{ value: string; label: string }> {
  const choices = new Map<string, string>();
  for (const line of lines) {
    const key = jmcScopeKey(line);
    if (!choices.has(key)) choices.set(key, jmcScopeText(line));
  }
  return [...choices]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => COLLATOR.compare(a.label, b.label));
}

export const jmcCategoryChoices = (lines: readonly JmcBoqLine[]): string[] =>
  [...new Set(lines.map((line) => line.category).filter(Boolean))].sort(COLLATOR.compare);

/** Every word has to be there, in any order: "earth 2.1" finds item 2.1, Earthwork. */
const matches = (searchText: string, search: string): boolean =>
  search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => searchText.includes(word));

export const filterJmcLines = (
  lines: readonly JmcBoqLine[],
  filter: JmcLineFilter,
  onForm: ReadonlySet<string>,
): JmcBoqLine[] =>
  lines.filter((line) => {
    if (filter.scope && jmcScopeKey(line) !== filter.scope) return false;
    if (filter.category && line.category !== filter.category) return false;
    if (filter.view !== "all") {
      const isAvailable = !jmcLineRefusal(line, onForm) && line.balanceQty !== 0;
      if (isAvailable !== (filter.view === "available")) return false;
    }
    return matches(line.searchText, filter.search);
  });

/* ── A certificate being raised ─────────────────────────────────────────────────────────────── */

/** A line of the form: the BOQ item, and the quantity as it was typed. */
export interface JmcFormRow {
  id: string;
  qty: string;
}

/** The rows in the order the certificate keeps its lines; one whose item has gone comes last. */
export function sortJmcRows(
  rows: readonly JmcFormRow[],
  lineById: ReadonlyMap<string, JmcBoqLine>,
): JmcFormRow[] {
  return [...rows].sort((a, b) => {
    const left = lineById.get(a.id);
    const right = lineById.get(b.id);
    return left && right ? compareJmcLines(left, right) : Number(!left) - Number(!right);
  });
}

/** What stops a line from being saved, or "". */
export function jmcRowProblem(row: JmcFormRow, line: JmcBoqLine | undefined): string {
  if (!line) return "This item is no longer in the BOQ. Take it off.";
  if (!row.qty.trim()) return "Enter what was measured, or 0.";
  const qty = parseQtyInput(row.qty);
  if (qty === null) return "Enter a number.";
  if (qty < 0) return "A quantity cannot be below zero.";
  const check = jmcQuantityCheck({
    executedQty: qty,
    boqQty: line.boqQty,
    totalCertifiedQty: line.certifiedQty,
  });
  if (!check.over) return "";
  return check.balance > 0
    ? `${qtyWithUnit(check.excess, line.unit)} too much: only ${qtyWithUnit(check.balance, line.unit)} is left to certify.`
    : "Nothing is left to certify on this item.";
}

/** Worth a second look before saving, though nothing stops it; "" when there is nothing to say. */
export function jmcRowNote(row: JmcFormRow, line: JmcBoqLine | undefined): string {
  const qty = parseQtyInput(row.qty);
  if (!line || qty === null || qty <= 0 || jmcRowProblem(row, line)) return "";
  if (line.balanceQty !== null && line.pendingQty > 0) {
    const beyond = round3(qty + line.pendingQty - line.balanceQty);
    if (beyond > 0) {
      return `Other JMCs hold ${qtyWithUnit(line.pendingQty, line.unit)} not certified yet. With this, ${qtyWithUnit(
        beyond,
        line.unit,
      )} more than the BOQ.`;
    }
  }
  if (line.rate === 0) return "The BOQ gives no rate, so this adds nothing to the value.";
  if (line.balanceQty === null) return "The BOQ gives no quantity, so there is nothing to check this against.";
  return "";
}

export interface JmcFormTotals {
  amount: number;
  /** Executed quantity by unit, in the order the units appear. */
  units: UnitQty[];
  /** Lines with something measured on them. */
  measured: number;
}

export function jmcFormTotals(
  rows: readonly JmcFormRow[],
  lineById: ReadonlyMap<string, JmcBoqLine>,
): JmcFormTotals {
  let amount = 0;
  const executed: UnitQty[] = [];
  for (const row of rows) {
    const line = lineById.get(row.id);
    const qty = parseQtyInput(row.qty);
    if (!line || qty === null || qty <= 0) continue;
    amount += qty * line.rate;
    executed.push({ unit: line.unit, qty });
  }
  return { amount, units: sumByUnit(executed), measured: executed.length };
}

/** A line as the register stores it. Billing Recon and Subcontractors read the same shape. */
export const jmcStoredItem = (line: JmcBoqLine, executedQty: number) => ({
  erpSlNo: line.erpSlNo,
  boqSlNo: line.boqSlNo,
  description: line.description,
  unit: line.unit,
  rate: line.rate,
  executedQty,
  totalAmount: executedQty * line.rate,
  boqQty: line.boqQty,
  totalCertifiedQty: line.certifiedQty,
  scope1: line.scope1,
  scope2: line.scope2,
});

/** The number a series gives next. */
export const jmcNumberOf = (series: {
  prefix?: unknown;
  format?: unknown;
  suffix?: unknown;
  startingIndex?: unknown;
}): string =>
  `${series.prefix || ""}${series.format || ""}${String(series.startingIndex).padStart(4, "0")}${series.suffix || ""}`;

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

export interface JmcRecord {
  id: string;
  entry: JmcRegisterEntry;
  jmcNo: string;
  woNo: string;
  /** The JMC date; the day it was raised where it has none. */
  date: Date | null;
  raisedAt: Date | null;
  raisedBy: string;
  raisedById: string;
  lines: JmcLine[];
  /** What the site measured, in money. */
  value: number;
  /** What the client certified, in money. */
  certified: number;
  /** Null when the certificate is worth nothing. */
  certifiedPct: number | null;
  place: JmcPlace;
  /** Where it is, in words: the stage it waits at, "Completed", "Rejected". */
  stage: string;
  status: string;
  /** When the stage it waits at is due; null once it is on nobody's desk. */
  deadline: Date | null;
  searchText: string;
}

const percent = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

/** Where a certificate is, in words. */
export function jmcPlaceText(
  place: JmcPlace,
  steps: readonly JmcWorkflowStepLike[],
  entry?: Pick<JmcRegisterEntry, "stage" | "status">,
): string {
  switch (place.kind) {
    case "stage":
      return steps[place.index]?.name ?? "—";
    case "removed":
      return place.stage ? `${place.stage} (no longer a stage)` : "A stage since removed";
    case "through":
      return "Completed";
    case "rejected":
      return text(entry?.status).toLowerCase() === "cancelled" ? "Cancelled" : "Rejected";
    default:
      return text(entry?.stage) || "—";
  }
}

const historyOf = (entry: JmcRegisterEntry): readonly Loose[] =>
  (Array.isArray(entry.history) ? (entry.history as readonly unknown[]) : []).filter(
    (log): log is Loose => Boolean(log) && typeof log === "object",
  );

export function jmcRecords(
  entries: readonly JmcRegisterEntry[],
  steps: readonly JmcWorkflowStepLike[],
): JmcRecord[] {
  return entries.map((entry): JmcRecord => {
    const lines = jmcLinesOf(entry);
    const { total, certified } = jmcTotals(itemsOf(entry));
    const place = jmcPlace(entry, steps);
    const history = historyOf(entry);
    const created = history.find((log) => text(log.action) === "Created") ?? history[0];
    const jmcNo = text(entry.jmcNo);
    const woNo = text((entry as unknown as Loose).woNo);
    return {
      id: entry.id,
      entry,
      jmcNo,
      woNo,
      date: jmcRaisedOn(entry),
      raisedAt: jmcDate(entry.createdAt),
      raisedBy: text(created?.userName),
      raisedById: text(created?.userId),
      lines,
      value: total,
      certified,
      certifiedPct: percent(certified, total),
      place,
      stage: jmcPlaceText(place, steps, entry),
      status: text(entry.status) || "Pending",
      deadline: place.kind === "stage" ? jmcDate(entry.deadline) : null,
      searchText: [jmcNo, woNo, ...lines.map((line) => `${line.boqSlNo} ${line.erpSlNo} ${line.description}`)]
        .join(" ")
        .toLowerCase(),
    };
  });
}

/** Which certificates: "" for all, still on their way, one stage, how they ended, or what is wrong with them. */
export const JMC_OPEN = "open";
export const JMC_THROUGH = "through";
export const JMC_REJECTED = "rejected";
export const JMC_REMOVED = "removed";
export const JMC_OVERDUE = "overdue";
export const JMC_UNOWNED = "unowned";
export const JMC_UNCERTIFIED = "uncertified";
export const jmcStageFilter = (stepId: string): string => `stage-${stepId}`;

export interface JmcRegisterFilter {
  search: string;
  where: string;
  /** `jmcScopeKey` of a line on it, or "". */
  scope: string;
  from: string;
  to: string;
}

export const NO_JMC_FILTER: JmcRegisterFilter = { search: "", where: "", scope: "", from: "", to: "" };

export function isJmcAt(
  record: Pick<JmcRecord, "place" | "deadline" | "entry" | "lines">,
  where: string,
  steps: readonly JmcWorkflowStepLike[],
  now: Date = new Date(),
  /** The directory: one whose people have all left waits with nobody as well. */
  people: readonly AssignablePerson[] = [],
): boolean {
  const { place, deadline, entry } = record;
  switch (where) {
    case "":
      return true;
    case JMC_OPEN:
      return place.kind !== "through" && place.kind !== "rejected";
    case JMC_OVERDUE:
      return place.kind === "stage" && deadline !== null && deadline.getTime() < now.getTime();
    case JMC_UNOWNED:
      return place.kind === "stage" && hasNobodyToAct(entry.assignees, people);
    case JMC_UNCERTIFIED:
      return isJmcLeftUncertified(record);
    default:
      return place.kind === "stage" ? jmcStageFilter(String(steps[place.index]?.id)) === where : place.kind === where;
  }
}

export const filterJmcRecords = (
  records: readonly JmcRecord[],
  filter: JmcRegisterFilter,
  steps: readonly JmcWorkflowStepLike[],
  now: Date = new Date(),
  people: readonly AssignablePerson[] = [],
): JmcRecord[] =>
  records.filter(
    (record) =>
      isJmcAt(record, filter.where, steps, now, people) &&
      (!filter.scope || record.lines.some((line) => jmcScopeKey(line) === filter.scope)) &&
      isWithinDays(record.date, filter.from, filter.to) &&
      matches(record.searchText, filter.search),
  );

/** When each configured stage was last approved, in order; null where it has not been. */
export function jmcStageDates(
  entry: JmcRegisterEntry,
  steps: readonly JmcWorkflowStepLike[],
): Array<Date | null> {
  const times = jmcApprovalTimes(historyOf(entry));
  return steps.map((step) => times.get(text(step.name)) ?? null);
}

export type JmcTrackState =
  /** Approved there. */
  | "done"
  /** It waits there now. */
  | "now"
  /** Turned down there. */
  | "stopped"
  /** Behind it, with no approval on record: the stage was added, or renamed, since. */
  | "skipped"
  /** Not reached. */
  | "ahead";

export interface JmcTrackStep {
  id: string;
  name: string;
  state: JmcTrackState;
  /** The day it was approved, or turned down, there. */
  at: Date | null;
}

/** One certificate's run, stage by stage. */
export function jmcTrack(
  { entry, place }: Pick<JmcRecord, "entry" | "place">,
  steps: readonly JmcWorkflowStepLike[],
): JmcTrackStep[] {
  const history = historyOf(entry);
  const approved = jmcApprovedSteps(history);
  const dates = jmcStageDates(entry, steps);
  const rejection =
    place.kind === "rejected" ? history.filter((log) => text(log.action) === "Reject").at(-1) : undefined;
  const stoppedAt = rejection ? steps.findIndex((step) => text(step.name) === text(rejection.stepName)) : -1;
  // Every stage before this one is behind it. Where that is not known, only the approvals say.
  const reached = place.kind === "stage" ? place.index : place.kind === "through" ? steps.length : stoppedAt;
  return steps.map((step, index): JmcTrackStep => {
    const at = (state: JmcTrackState, date: Date | null = null): JmcTrackStep => ({
      id: String(step.id),
      name: step.name,
      state,
      at: date,
    });
    if (place.kind === "stage" && index === place.index) return at("now");
    if (index === stoppedAt) return at("stopped", jmcDate(rejection?.timestamp));
    const isApproved = approved.has(text(step.name));
    if (reached < 0 ? isApproved : index < reached) return isApproved ? at("done", dates[index]) : at("skipped");
    return at("ahead");
  });
}

/** Nobody can move it on until it is given to somebody: its stage is gone, or nobody there can act. */
export const isJmcStuck = (
  { place, entry }: Pick<JmcRecord, "place" | "entry">,
  people: readonly AssignablePerson[],
): boolean =>
  place.kind === "removed" || (place.kind === "stage" && hasNobodyToAct(entry.assignees, people));

/**
 * Through every stage with a line nobody entered a certified quantity for. That line counts as
 * nothing certified until somebody who enters them at a stage does it from the JMC log.
 */
export const isJmcLeftUncertified = ({ place, lines }: Pick<JmcRecord, "place" | "lines">): boolean =>
  place.kind === "through" && lines.some((line) => line.certifiedQty === null);

/* ── Certified quantities, once the run is over ─────────────────────────────────────────────── */

/** The stage action that enters them, and how the history names it when it is done afterwards. */
export const JMC_CERTIFY_ACTION = "Update Certified Qty";

/** What is wrong with a certified quantity as typed, or "". Left empty, a line stays not certified yet. */
export function jmcCertifiedProblem(
  typed: string,
  line: Pick<JmcLine, "executedQty" | "certifiedQty" | "unit">,
): string {
  if (!typed.trim()) return line.certifiedQty === null ? "" : "Enter what was certified, or 0.";
  const qty = parseQtyInput(typed);
  if (qty === null) return "Enter a number.";
  if (qty === line.certifiedQty) return "";
  if (qty < 0) return "A quantity cannot be below zero.";
  return round3(qty - line.executedQty) > 0 ? `Only ${qtyWithUnit(line.executedQty, line.unit)} was executed.` : "";
}

export interface JmcCertifiedChange {
  /** The line's place among the certificate's lines. */
  index: number;
  from: number | null;
  to: number;
}

/** What was typed that is not on the certificate yet, line by line. */
export const jmcCertifiedChanges = (
  lines: readonly JmcLine[],
  typed: readonly string[],
): JmcCertifiedChange[] =>
  lines.flatMap(({ certifiedQty }, index) => {
    const to = parseQtyInput(typed[index] ?? "");
    return to === null || to === certifiedQty ? [] : [{ index, from: certifiedQty, to }];
  });

/** The comment of the history line: every quantity that changed, what it was, and why. */
export const jmcCertifiedWords = (
  lines: readonly JmcLine[],
  changes: readonly JmcCertifiedChange[],
  reason: string,
): string =>
  `${changes
    .map(({ index, from, to }) => {
      const { boqSlNo, unit } = lines[index]!;
      const before = from === null ? "not certified before" : `was ${formatQuantity(from)}`;
      return `${boqSlNo || `Item ${index + 1}`}: ${qtyWithUnit(to, unit)}, ${before}`;
    })
    .join("; ")}. Reason: ${reason.trim()}`;

/** The certificate's items as stored, with the changed quantities in them and nothing else touched. */
export function withJmcCertified(items: unknown, changes: readonly JmcCertifiedChange[]): unknown[] {
  const byLine = new Map(changes.map(({ index, to }) => [index, to]));
  let line = -1;
  return (Array.isArray(items) ? (items as readonly unknown[]) : []).map((item) => {
    // Counted as `itemsOf` counts them.
    if (!item || typeof item !== "object") return item;
    line += 1;
    return byLine.has(line) ? { ...item, certifiedQty: byLine.get(line) } : item;
  });
}

/** The same lines with the same quantities on them. */
export const sameJmcQuantities = (a: readonly JmcLine[], b: readonly JmcLine[]): boolean =>
  a.length === b.length &&
  a.every(
    (line, index) =>
      line.key === b[index]!.key &&
      line.executedQty === b[index]!.executedQty &&
      line.certifiedQty === b[index]!.certifiedQty,
  );

export interface JmcLineTotals {
  /** Quantities by unit. Empty, not zero, for what nobody has certified yet. */
  executed: UnitQty[];
  certified: UnitQty[];
  amount: number;
  certifiedAmount: number;
  /** Lines without a certified quantity. */
  uncertified: number;
}

/** What the lines of a certificate come to. */
export function jmcLineTotals(lines: readonly JmcLine[]): JmcLineTotals {
  const certified = lines.filter((line) => line.certifiedQty !== null);
  return {
    executed: sumByUnit(lines.map(({ unit, executedQty }) => ({ unit, qty: executedQty }))),
    certified: sumByUnit(certified.map(({ unit, certifiedQty }) => ({ unit, qty: certifiedQty ?? 0 }))),
    amount: lines.reduce((sum, line) => sum + line.amount, 0),
    certifiedAmount: lines.reduce((sum, line) => sum + line.certifiedAmount, 0),
    uncertified: lines.length - certified.length,
  };
}

/** The numbers of the subcontractors' bills made from a certificate: each of their lines names its JMC. */
export const billsFromJmc = (bills: readonly Loose[], jmcId: string): string[] =>
  bills
    .filter(
      ({ items }) =>
        Array.isArray(items) && items.some((item) => text((item as Loose | null)?.jmcEntryId) === jmcId),
    )
    .map((bill) => text(bill.billNo) || text(bill.proformaNo) || "one without a number");

/** What a list of certificates comes to; the rejected are counted, and left out of the money. */
export function jmcListTotals(records: readonly JmcRecord[]) {
  const totals = { count: records.length, value: 0, certified: 0, open: 0, openValue: 0, through: 0, rejected: 0 };
  for (const { place, value, certified } of records) {
    if (place.kind === "rejected") {
      totals.rejected += 1;
      continue;
    }
    totals.value += value;
    totals.certified += certified;
    if (place.kind === "through") {
      totals.through += 1;
    } else {
      totals.open += 1;
      totals.openValue += value;
    }
  }
  return { ...totals, certifiedPct: percent(totals.certified, totals.value) };
}

/* ── Its papers ─────────────────────────────────────────────────────────────────────────────── */

export interface JmcFile {
  name: string;
  url: string;
}

/** The papers on a certificate: the last approval's first, then what came with a certified quantity. */
export function jmcFiles(entry: JmcRegisterEntry): JmcFile[] {
  const files = new Map<string, JmcFile>();
  const add = (file: unknown) => {
    const { name, url } = (file ?? {}) as { name?: unknown; url?: unknown };
    const address = text(url);
    if (/^https?:/i.test(address) && !files.has(address)) {
      files.set(address, { url: address, name: text(name) || "Attached file" });
    }
  };
  historyOf(entry)
    .filter((log) => log.attachment)
    .map((log) => ({
      isApproval: JMC_APPROVE_ACTIONS.includes(text(log.action)),
      at: jmcDate(log.timestamp)?.getTime() ?? 0,
      file: log.attachment,
    }))
    .sort((a, b) => Number(b.isApproval) - Number(a.isApproval) || b.at - a.at)
    .forEach(({ file }) => add(file));
  const sent = (entry as unknown as Loose).certifiedAttachments;
  for (const file of Array.isArray(sent) ? sent : []) add(file);
  return [...files.values()];
}

/**
 * The certificate on paper. Billing Recon's page prints it, told that the record is the project's; it
 * finds the project by its name in the address, so without a name there is nothing to open.
 */
export function jmcPrintHref(projectName: unknown, jmcId: string): string {
  const slug = jmcSlugify(written(projectName));
  return slug && jmcId
    ? `/billing-recon/${encodeURIComponent(slug)}/jmc/${encodeURIComponent(jmcId)}/print?register=project`
    : "";
}

/* ── Reports ────────────────────────────────────────────────────────────────────────────────── */

export interface JmcItemReading {
  id: string;
  erpSlNo: string;
  boqSlNo: string;
  scope: string;
  description: string;
  unit: string;
  boqQty: number;
  executedQty: number;
  certifiedQty: number;
  /** Executed on lines nobody has certified yet. */
  pendingQty: number;
  /** BOQ quantity no JMC of the project has certified; null where the BOQ gives none. */
  balanceQty: number | null;
  /** Certified beyond the BOQ quantity, on all of them. */
  overQty: number;
  value: number;
  certifiedValue: number;
  /** How many certificates it is on. */
  jmcs: number;
}

/**
 * Every BOQ item on these certificates and what has become of it. The rejected ones are left out.
 *
 * What is left of an item is counted over `all` the project's certificates, whichever of them are
 * chosen: a report of one month must not say that what earlier months certified is still to do.
 */
export function jmcByItem(records: readonly JmcRecord[], all: readonly JmcRecord[] = records): JmcItemReading[] {
  const whole = all === records ? null : new Map(jmcByItem(all).map((item) => [item.id, item]));
  const items = new Map<string, { reading: JmcItemReading; on: Set<string>; datedAt: number }>();
  for (const record of records) {
    if (record.place.kind === "rejected") continue;
    for (const line of record.lines) {
      // Lines without a serial number are told apart by what they say.
      const id = line.boqSlNo ? line.key : `${line.key}${line.description.toLowerCase()}`;
      let item = items.get(id);
      if (!item) {
        item = {
          reading: {
            id,
            erpSlNo: line.erpSlNo,
            boqSlNo: line.boqSlNo,
            scope: jmcScopeText(line),
            description: line.description,
            unit: line.unit,
            boqQty: 0,
            executedQty: 0,
            certifiedQty: 0,
            pendingQty: 0,
            balanceQty: null,
            overQty: 0,
            value: 0,
            certifiedValue: 0,
            jmcs: 0,
          },
          on: new Set(),
          datedAt: -Infinity,
        };
        items.set(id, item);
      }
      const { reading } = item;
      // A variation can change the BOQ quantity; the newest certificate carries the latest one.
      const at = record.raisedAt?.getTime() ?? 0;
      if (line.boqQty > 0 && at >= item.datedAt) {
        reading.boqQty = line.boqQty;
        item.datedAt = at;
      }
      reading.executedQty = round3(reading.executedQty + line.executedQty);
      if (line.certifiedQty === null) reading.pendingQty = round3(reading.pendingQty + line.executedQty);
      else reading.certifiedQty = round3(reading.certifiedQty + line.certifiedQty);
      reading.value += line.amount;
      reading.certifiedValue += line.certifiedAmount;
      item.on.add(record.id);
    }
  }
  return [...items.values()]
    .map(({ reading, on }) => {
      const { boqQty, certifiedQty } = whole?.get(reading.id) ?? reading;
      return {
        ...reading,
        jmcs: on.size,
        boqQty,
        balanceQty: balanceOf(boqQty, certifiedQty),
        overQty: boqQty > 0 ? Math.max(0, round3(certifiedQty - boqQty)) : 0,
      };
    })
    .sort((a, b) => compareJmcLines(a, b) || COLLATOR.compare(a.scope, b.scope));
}

export interface JmcStageWork {
  id: string;
  /** The stage's place in the run, 0-based. */
  stageIndex: number;
  stage: string;
  /** Empty where a certificate waits with nobody. */
  userId: string;
  /** The person's name as the history last wrote it; "" for somebody who has not acted yet. */
  userName: string;
  /** Certificates the person sent on from here. */
  sentOn: number;
  rejected: number;
  /** Waiting for the person here now. */
  waiting: number;
  /** Mean days from a certificate reaching the stage to the person deciding it; null when unknown. */
  averageDays: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Who did what at each stage. A certificate that came back and was sent on again counts once; the time
 * runs from the approval before it, or from the day it was raised.
 */
export function jmcStageWork(
  records: readonly JmcRecord[],
  steps: readonly JmcWorkflowStepLike[],
): JmcStageWork[] {
  const people = new Map<
    string,
    {
      stageIndex: number;
      userId: string;
      userName: string;
      sentOn: Set<string>;
      rejected: Set<string>;
      waiting: number;
      days: number[];
    }
  >();
  const at = (stageIndex: number, userId: string) => {
    const id = `${stageIndex}|${userId}`;
    let person = people.get(id);
    if (!person) {
      person = { stageIndex, userId, userName: "", sentOn: new Set(), rejected: new Set(), waiting: 0, days: [] };
      people.set(id, person);
    }
    return person;
  };

  for (const record of records) {
    const history = historyOf(record.entry);
    const approvals = jmcApprovalTimes(history);
    steps.forEach((step, index) => {
      const name = text(step.name);
      const reached =
        index === 0 ? (record.raisedAt ?? record.date) : (approvals.get(text(steps[index - 1].name)) ?? null);
      for (const log of history) {
        if (text(log.stepName) !== name) continue;
        const isApproval = JMC_APPROVE_ACTIONS.includes(text(log.action));
        if (!isApproval && text(log.action) !== "Reject") continue;
        const person = at(index, text(log.userId));
        person.userName = text(log.userName) || person.userName;
        (isApproval ? person.sentOn : person.rejected).add(record.id);
        const decided = jmcDate(log.timestamp);
        if (reached && decided && decided.getTime() >= reached.getTime()) {
          person.days.push((decided.getTime() - reached.getTime()) / DAY_MS);
        }
      }
    });
    if (record.place.kind === "stage") {
      const waitingFor = new Set((record.entry.assignees ?? []).map(String));
      for (const userId of waitingFor.size ? waitingFor : [""]) at(record.place.index, userId).waiting += 1;
    }
  }

  return [...people]
    .map(([id, person]): JmcStageWork => ({
      id,
      stageIndex: person.stageIndex,
      stage: steps[person.stageIndex].name,
      userId: person.userId,
      userName: person.userName,
      sentOn: person.sentOn.size,
      rejected: person.rejected.size,
      waiting: person.waiting,
      averageDays: person.days.length
        ? Math.round((person.days.reduce((sum, days) => sum + days, 0) / person.days.length) * 10) / 10
        : null,
    }))
    .sort((a, b) => a.stageIndex - b.stageIndex || b.sentOn - a.sentOn || a.userId.localeCompare(b.userId));
}

export interface JmcStageRow {
  id: string;
  name: string;
  /** Certificates waiting there now, what they come to, and how many have run out of time. */
  waiting: number;
  waitingValue: number;
  overdue: number;
  /** Certificates approved there, and turned down there, at least once. */
  approved: number;
  rejected: number;
  /** Mean days from reaching the stage to its approval, as the dashboard counts them. */
  averageDays: number | null;
}

/** What waits at each stage and what has been decided there, in workflow order. */
export function jmcStageRows(
  records: readonly JmcRecord[],
  steps: readonly JmcWorkflowStepLike[],
  now: Date,
): JmcStageRow[] {
  const { stageTimes } = analyseJmcRegister({ entries: records.map(({ entry }) => entry), steps, now });
  return steps.map((step, index): JmcStageRow => {
    const name = text(step.name);
    const here = records.filter(({ place }) => place.kind === "stage" && place.index === index);
    return {
      id: String(step.id),
      name: step.name,
      waiting: here.length,
      waitingValue: here.reduce((sum, { value }) => sum + value, 0),
      overdue: here.filter((record) => isJmcAt(record, JMC_OVERDUE, steps, now)).length,
      approved: records.filter(({ entry }) => jmcApprovedSteps(historyOf(entry)).has(name)).length,
      rejected: records.filter(({ entry }) =>
        historyOf(entry).some((log) => text(log.action) === "Reject" && text(log.stepName) === name),
      ).length,
      averageDays: stageTimes[index].averageDays,
    };
  });
}

/** What each person raised, the most first. */
export function jmcByRaiser(records: readonly JmcRecord[]) {
  const raisers = new Map<string, { id: string; name: string; records: JmcRecord[] }>();
  for (const record of records) {
    // Old certificates carry a name without an id, or neither.
    const id = record.raisedById || `name:${record.raisedBy.toLowerCase()}`;
    const raiser = raisers.get(id) ?? { id, name: "", records: [] };
    raiser.name ||= record.raisedBy;
    raiser.records.push(record);
    raisers.set(id, raiser);
  }
  return [...raisers.values()]
    .map(({ id, name, records: raised }) => ({ id, name, ...jmcListTotals(raised) }))
    .sort((a, b) => b.count - a.count || COLLATOR.compare(a.name, b.name));
}

export type JmcRaiserRow = ReturnType<typeof jmcByRaiser>[number];

export interface JmcPeriod {
  /** `from|to`, both days included. */
  value: string;
  label: string;
}

export interface JmcPeriods {
  /** April to March: "2026-27". */
  financialYears: JmcPeriod[];
  years: JmcPeriod[];
  months: JmcPeriod[];
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** The years and months these certificates are dated in, the newest first. */
export function jmcPeriods(records: readonly Pick<JmcRecord, "date">[]): JmcPeriods {
  const financialYears = new Set<number>();
  const years = new Set<number>();
  const months = new Set<number>();
  for (const { date } of records) {
    if (!date) continue;
    const year = date.getFullYear();
    const month = date.getMonth();
    years.add(year);
    months.add(year * 12 + month);
    financialYears.add(month >= 3 ? year : year - 1);
  }
  const newestFirst = (values: Set<number>) => [...values].sort((a, b) => b - a);
  const two = (value: number) => String(value).padStart(2, "0");
  return {
    financialYears: newestFirst(financialYears).map((year) => ({
      value: `${year}-04-01|${year + 1}-03-31`,
      label: `${year}-${two((year + 1) % 100)}`,
    })),
    years: newestFirst(years).map((year) => ({ value: `${year}-01-01|${year}-12-31`, label: String(year) })),
    months: newestFirst(months).map((at) => {
      const year = Math.floor(at / 12);
      const month = at % 12;
      const days = new Date(year, month + 1, 0).getDate();
      return {
        value: `${year}-${two(month + 1)}-01|${year}-${two(month + 1)}-${days}`,
        label: `${MONTHS[month]} ${year}`,
      };
    }),
  };
}

/** The people who raised these certificates, each once, by name. */
export function jmcRaisers(records: readonly JmcRecord[]): Array<{ id: string; name: string }> {
  const raisers = new Map<string, string>();
  for (const { raisedById, raisedBy } of records) {
    if (raisedById && !raisers.has(raisedById)) raisers.set(raisedById, raisedBy);
  }
  return [...raisers].map(([id, name]) => ({ id, name })).sort((a, b) => COLLATOR.compare(a.name, b.name));
}
