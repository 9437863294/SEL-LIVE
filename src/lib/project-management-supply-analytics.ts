/**
 * Supply chain analytics — the numbers a project manager acts on, computed from the registers the
 * supply module already maintains.
 *
 * The module can answer "what is the state of this document" on every screen. What it cannot
 * answer, and what a procurement head actually asks, is: *where is my money stuck, for how long,
 * and whose fault is it.* That needs the whole chain read at once and measured against value and
 * elapsed time rather than counts of rows.
 *
 * The chain measured here, in order:
 *   PO → Manufacturing Clearance → Inspection → MDCC → Dispatch Instruction → GRN → MVAC
 *
 * Three deliberate choices run through everything below:
 *
 *  1. VALUE, NOT COUNTS. Every figure is also expressed in rupees at the PO line rate. "Eleven
 *     items awaiting MDCC" is not a decision; "₹48 lakh awaiting MDCC, oldest 31 days" is.
 *
 *  2. UNITS ARE NEVER SUMMED ACROSS LINES. A project mixes Nos, MT, km and lots, so a total
 *     quantity across lines is meaningless. Quantities stay per line; only value aggregates.
 *
 *  3. ABSENT IS NOT ZERO. A stage with no document recorded has `undefined` elapsed time, not 0
 *     days, and is excluded from medians — otherwise every unstarted line would drag the cycle
 *     time toward zero and hide the real delay.
 *
 * Pure (no Firebase, no React) so every rule here is unit-testable with `node --test`.
 */

import { storedIndentLines } from "./project-management-indent-workflow.ts";
import type { SupplyLedgerStage } from "./project-management-supply-ledger.ts";

/* ── The chain ──────────────────────────────────────────────────────────────────────────────── */

/** Every gate a manufactured PO line passes, including the two that live outside the supply ledger. */
export const SUPPLY_CHAIN_GATES = [
  "ordered",
  "mc",
  "inspection",
  "mdcc",
  "di",
  "grn",
  "mvac",
] as const;
export type SupplyChainGate = (typeof SUPPLY_CHAIN_GATES)[number];

export const SUPPLY_GATE_LABELS: Record<SupplyChainGate, string> = {
  ordered: "Ordered",
  mc: "Cleared to manufacture",
  inspection: "Inspected",
  mdcc: "Client cleared (MDCC)",
  di: "Dispatched",
  grn: "Received at site",
  mvac: "Client accepted (MVAC)",
};

/** Which party a gate is waiting on — the single most useful grouping when chasing a stuck item. */
export const SUPPLY_GATE_OWNER: Record<SupplyChainGate, string> = {
  ordered: "SEL procurement",
  mc: "SEL engineering",
  inspection: "Inspector",
  mdcc: "Client",
  di: "Vendor",
  grn: "Site store",
  mvac: "Client",
};

/** A gate as the step it is, for saying what waits there: "waiting at MDCC". */
export const SUPPLY_GATE_NAMES: Record<SupplyChainGate, string> = {
  ordered: "Purchase order",
  mc: "Manufacturing clearance",
  inspection: "Inspection",
  mdcc: "MDCC",
  di: "Dispatch",
  grn: "GRN",
  mvac: "MVAC",
};

/** A document undecided for this many days is flagged, and for twice as many it is critical. */
export const SUPPLY_STALLED_DAYS = 21;

/* ── Inputs ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * One PO line, with what each gate has accepted against it.
 *
 * Deliberately a flat shape rather than the four workspace types: the caller already holds those
 * and knows how to read them, and keeping this module ignorant of them is what makes it testable
 * without Firebase. `buildSupplyChainLines` (project-management-supply-chain-lines.ts) does the
 * flattening.
 */
export interface SupplyChainLine {
  poId: string;
  poNumber: string;
  poLineId: string;
  boqItemId?: string;
  boqSlNo?: string;
  itemDescription: string;
  unit: string;
  vendorId?: string;
  vendorName?: string;
  /** PO line rate, for valuing every quantity below. */
  rate: number;
  orderedQty: number;
  /** Quantity cancelled against the line — never reaches any gate. */
  cancelledQty?: number;
  /**
   * The BOQ marks the item as needing no inspection, so it goes from manufacturing clearance straight
   * to dispatch. Inspection and MDCC never see it, and it is not waiting there.
   */
  directPath?: boolean;
  /** Σ accepted at each gate. Absent (not zero) where the gate has recorded nothing. */
  acceptedQtyByGate: Partial<Record<SupplyChainGate, number>>;
  /** Σ presented-but-undecided at each gate: work in progress sitting with someone. */
  inFlightQtyByGate?: Partial<Record<SupplyChainGate, number>>;
  /** Σ presented − accepted on decided documents: what came back for rework. */
  rejectedQtyByGate?: Partial<Record<SupplyChainGate, number>>;
  /** Earliest date each gate accepted anything, `yyyy-mm-dd`. Drives cycle time. */
  firstAcceptedDateByGate?: Partial<Record<SupplyChainGate, string>>;
  /** Oldest open (undecided) document date at each gate. Drives ageing. */
  oldestOpenDateByGate?: Partial<Record<SupplyChainGate, string>>;
  /** PO dates, for schedule risk. */
  poDate?: string;
  poEndDate?: string;
  /** Open Critical/Major observations anywhere on this line — these block release downstream. */
  blockingObservationCount?: number;
  /** GRN's discrepancy split, where recorded. */
  shortQty?: number;
  damagedQty?: number;
}

const round = (value: number, places = 3): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const num = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Whole days between two `yyyy-mm-dd` dates. Null when either is missing or unparseable — the
 * caller must then exclude the line rather than substitute zero. */
export function daysBetween(from?: string, to?: string): number | null {
  if (!from || !to) return null;
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

export function daysSince(date: string | undefined, today: Date): number | null {
  if (!date) return null;
  const then = new Date(`${date}T00:00:00`);
  if (Number.isNaN(then.getTime())) return null;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((start.getTime() - then.getTime()) / 86_400_000);
}

/**
 * The middle value, which is what a cycle time should be reported as.
 *
 * One certificate that sat with a client for eight months drags a mean far past anything a
 * planner would recognise; the median says what normally happens, and `p90` below says how bad
 * the tail gets. Reporting both is the honest pair.
 */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? round((sorted[middle - 1] + sorted[middle]) / 2, 1)
    : round(sorted[middle], 1);
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round(sorted[index], 1);
}

/**
 * The gate a line's quantity comes from on its way to this one, or null when the line does not pass
 * this one at all.
 */
export function supplyGateAbove(
  line: Pick<SupplyChainLine, "directPath">,
  gate: SupplyChainGate,
): SupplyChainGate | null {
  if (line.directPath) {
    if (gate === "inspection" || gate === "mdcc") return null;
    if (gate === "di") return "mc";
  }
  const position = SUPPLY_CHAIN_GATES.indexOf(gate);
  return position > 0 ? SUPPLY_CHAIN_GATES[position - 1] : null;
}

/** What has come through a gate: what it accepted or, at the order itself, what was not cancelled. */
const qtyThrough = (line: SupplyChainLine, gate: SupplyChainGate): number =>
  gate === "ordered"
    ? Math.max(0, num(line.orderedQty) - num(line.cancelledQty))
    : num(line.acceptedQtyByGate[gate]);

/** What has come through the gate above and not through this one yet. */
export function supplyWaitingQty(line: SupplyChainLine, gate: SupplyChainGate): number {
  const above = supplyGateAbove(line, gate);
  return above ? round(Math.max(0, qtyThrough(line, above) - qtyThrough(line, gate))) : 0;
}

/** The order's completion date has passed, and nothing of what it still asks for has been received. */
export const isSupplyLineOverdue = (line: SupplyChainLine, today: Date): boolean =>
  (daysSince(line.poEndDate, today) ?? 0) > 0 &&
  qtyThrough(line, "ordered") > 0 &&
  num(line.acceptedQtyByGate.grn) <= 0;

/* ── 1. Pipeline funnel ─────────────────────────────────────────────────────────────────────── */

export interface SupplyFunnelStage {
  gate: SupplyChainGate;
  label: string;
  owner: string;
  /** Lines that have any accepted quantity at this gate. */
  lineCount: number;
  /** Σ accepted qty × rate. */
  value: number;
  /** Value as a percentage of the ordered value — the cumulative conversion. */
  pctOfOrdered: number;
  /** Value that cleared the previous gate but not this one: the leak at this step. */
  leakedValue: number;
  /** Undecided value sitting at this gate right now. */
  inFlightValue: number;
  /** Value that was presented here and bounced back for rework. */
  rejectedValue: number;
}

/**
 * The chain as a funnel, by value.
 *
 * `leakedValue` is the number worth looking at: it is not loss, it is *work not yet done* at that
 * step, and the biggest one is where the project is actually blocked. Reading conversion
 * percentages alone hides this, because a gate late in the chain always looks worst simply by
 * being late.
 */
export function buildSupplyFunnel(lines: SupplyChainLine[]): SupplyFunnelStage[] {
  const orderedValue = lines.reduce(
    (sum, line) => sum + Math.max(0, num(line.orderedQty) - num(line.cancelledQty)) * num(line.rate),
    0,
  );

  return SUPPLY_CHAIN_GATES.map((gate) => {
    let value = 0;
    let handedDownValue = 0;
    let passedOnValue = 0;
    let inFlightValue = 0;
    let rejectedValue = 0;
    let lineCount = 0;

    for (const line of lines) {
      const rate = num(line.rate);
      const accepted = qtyThrough(line, gate);
      if (accepted > 0) {
        value += accepted * rate;
        lineCount += 1;
      }
      // Only a line that passes this gate can be held up at it.
      const above = supplyGateAbove(line, gate);
      if (above) {
        handedDownValue += qtyThrough(line, above) * rate;
        passedOnValue += accepted * rate;
      }
      inFlightValue += num(line.inFlightQtyByGate?.[gate]) * rate;
      rejectedValue += num(line.rejectedQtyByGate?.[gate]) * rate;
    }

    const stage: SupplyFunnelStage = {
      gate,
      label: SUPPLY_GATE_LABELS[gate],
      owner: SUPPLY_GATE_OWNER[gate],
      lineCount,
      value: round(value, 2),
      pctOfOrdered: orderedValue > 0 ? Math.round((value / orderedValue) * 100) : 0,
      leakedValue: round(Math.max(0, handedDownValue - passedOnValue), 2),
      inFlightValue: round(inFlightValue, 2),
      rejectedValue: round(rejectedValue, 2),
    };
    return stage;
  });
}

/* ── 1b. The whole pipeline, measured against the BOQ ───────────────────────────────────────── */

/** What the project set out to buy, before any of it was ordered. */
export interface SupplyDemand {
  /** Σ value of the BOQ lines whose Scope 2 is Supply. */
  boqValue: number;
  boqLineCount: number;
  /** Σ indented qty × the BOQ line's own rate — demand raised, whether or not it is ordered yet. */
  indentedValue: number;
  indentedLineCount: number;
}

type DemandRecord = Record<string, unknown>;

const isSupplyScope = (item: DemandRecord): boolean =>
  String(item["Scope 2"] ?? "").trim().toLowerCase() === "supply";

/** Rate per unit, under whichever of the BOQ's rate headers this import happened to use. */
const boqRate = (item: DemandRecord): number =>
  num(item["Budget Price"] ?? item["Unit Rate"] ?? item.Rate ?? item.rate);

const boqQty = (item: DemandRecord): number => num(item.QTY ?? item.Quantity ?? item.quantity);

/**
 * The demand side of the pipeline, from the BOQ and the indents raised against it.
 *
 * Indented value is priced at the BOQ rate rather than at any quoted rate: at indent time nothing
 * has been quoted, so the BOQ is the only price there is, and it keeps this stage comparable with
 * the BOQ stage it is measured against.
 */
export function buildSupplyDemand(
  boqItems: readonly DemandRecord[],
  indents: readonly DemandRecord[],
): SupplyDemand {
  const supplyItems = boqItems.filter(isSupplyScope);
  const rateByBoqItemId = new Map<string, number>();
  let boqValue = 0;
  for (const item of supplyItems) {
    const stored = num(item["Total Amount"] ?? item.totalAmount);
    boqValue += stored > 0 ? stored : boqQty(item) * boqRate(item);
    rateByBoqItemId.set(String(item.id ?? ""), boqRate(item));
  }

  const indentedQtyByBoqItem = new Map<string, number>();
  for (const indent of indents) {
    if (["Rejected", "Cancelled"].includes(String(indent.status ?? ""))) continue;
    for (const item of storedIndentLines(indent)) {
      const boqItemId = String(item.boqItemId ?? "");
      // Only lines that belong to the supply scope; an indent may span scopes.
      if (!boqItemId || !rateByBoqItemId.has(boqItemId)) continue;
      indentedQtyByBoqItem.set(
        boqItemId,
        (indentedQtyByBoqItem.get(boqItemId) ?? 0) + num(item.requestedQty ?? item.qty),
      );
    }
  }

  let indentedValue = 0;
  for (const [boqItemId, qty] of indentedQtyByBoqItem) {
    indentedValue += qty * (rateByBoqItemId.get(boqItemId) ?? 0);
  }

  return {
    boqValue,
    boqLineCount: supplyItems.length,
    indentedValue,
    indentedLineCount: indentedQtyByBoqItem.size,
  };
}

export interface SupplyPipelineStage {
  key: "boq" | "indent" | SupplyChainGate;
  label: string;
  value: number;
  lineCount: number;
  /** Share of the BOQ baseline, 0–100. null when the BOQ carries no value to measure against. */
  pctOfBoq: number | null;
}

/**
 * The full pipeline as a single scale: what the BOQ says this project will buy, and how much of
 * that value has reached each gate.
 *
 * The funnel in `buildSupplyFunnel` is based on *ordered* value, which answers "how is the order
 * book converting". This one is based on BOQ value, which answers the earlier question — "how much
 * of what we promised to buy have we actually bought, and received" — and so it leads with the two
 * stages that happen before a PO exists.
 */
export function buildSupplyPipeline(input: {
  demand: SupplyDemand;
  funnel: SupplyFunnelStage[];
}): SupplyPipelineStage[] {
  const { demand, funnel } = input;
  const share = (value: number) =>
    demand.boqValue > 0 ? Math.round((value / demand.boqValue) * 1000) / 10 : null;

  return [
    {
      key: "boq",
      label: "BOQ",
      value: demand.boqValue,
      lineCount: demand.boqLineCount,
      pctOfBoq: demand.boqValue > 0 ? 100 : null,
    },
    {
      key: "indent",
      label: "Indented",
      value: demand.indentedValue,
      lineCount: demand.indentedLineCount,
      pctOfBoq: share(demand.indentedValue),
    },
    ...funnel.map((stage) => ({
      key: stage.gate,
      label: stage.gate === "ordered" ? "PO placed" : stage.label,
      value: stage.value,
      lineCount: stage.lineCount,
      pctOfBoq: share(stage.value),
    })),
  ];
}

/* ── 2. Where value is stuck ────────────────────────────────────────────────────────────────── */

export interface SupplyBottleneck {
  gate: SupplyChainGate;
  label: string;
  owner: string;
  /** Lines whose value has cleared the gate above but not this one. */
  stuckLineCount: number;
  /** Value that has cleared the gate above and is waiting on this one. */
  stuckValue: number;
  /** Of that, the part already presented and sitting undecided with the owner. */
  inFlightValue: number;
  /** The rest: on no document yet, so it waits for SEL to raise one and not for the owner. */
  unraisedValue: number;
  /** Days since the oldest open document at this gate. */
  oldestDays: number | null;
  /** Σ value × days waiting ÷ value — how long a rupee waits here on average. */
  valueWeightedAgeDays: number | null;
}

/**
 * Where the money is, and how long it has been there.
 *
 * `valueWeightedAgeDays` is the discriminator a plain oldest-days count misses: one trivial line
 * stuck for 90 days is a nuisance, while forty lakh stuck for 30 days is the project slipping.
 * Weighting age by value ranks those correctly.
 */
export function buildSupplyBottlenecks(
  lines: SupplyChainLine[],
  today: Date = new Date(),
): SupplyBottleneck[] {
  const gates = SUPPLY_CHAIN_GATES.filter((gate) => gate !== "ordered");

  return gates.map((gate) => {
    let stuckValue = 0;
    let inFlightValue = 0;
    let unraisedValue = 0;
    let stuckLineCount = 0;
    let oldestDays: number | null = null;
    let weightedAge = 0;
    let weightedBase = 0;

    for (const line of lines) {
      const rate = num(line.rate);
      const above = supplyGateAbove(line, gate);
      const pending = supplyWaitingQty(line, gate);
      if (!above || pending <= 0) continue;

      const pendingValue = pending * rate;
      stuckValue += pendingValue;
      stuckLineCount += 1;
      const presented = num(line.inFlightQtyByGate?.[gate]);
      inFlightValue += presented * rate;
      unraisedValue += Math.max(0, pending - presented) * rate;

      // Age from the oldest open document here, falling back to when the upstream gate passed the
      // work down — a line nobody has even raised a document for is still waiting, and from then.
      const since =
        daysSince(line.oldestOpenDateByGate?.[gate], today) ??
        daysSince(above === "ordered" ? line.poDate : line.firstAcceptedDateByGate?.[above], today);
      if (since != null && since >= 0) {
        if (oldestDays == null || since > oldestDays) oldestDays = since;
        weightedAge += since * pendingValue;
        weightedBase += pendingValue;
      }
    }

    return {
      gate,
      label: SUPPLY_GATE_LABELS[gate],
      owner: SUPPLY_GATE_OWNER[gate],
      stuckLineCount,
      stuckValue: round(stuckValue, 2),
      inFlightValue: round(inFlightValue, 2),
      unraisedValue: round(unraisedValue, 2),
      oldestDays,
      valueWeightedAgeDays: weightedBase > 0 ? round(weightedAge / weightedBase, 1) : null,
    };
  });
}

/* ── 3. Cycle time ──────────────────────────────────────────────────────────────────────────── */

export interface SupplyCycleTime {
  from: SupplyChainGate;
  to: SupplyChainGate;
  label: string;
  owner: string;
  /** Lines that have cleared BOTH gates, so the step can actually be measured. */
  sampleSize: number;
  medianDays: number | null;
  p90Days: number | null;
  worstDays: number | null;
}

/**
 * How long each step takes, measured only on lines that have completed it.
 *
 * A step is measured from the date the upstream gate first accepted to the date this gate first
 * accepted. Lines that never reached the second gate are excluded rather than counted as zero or
 * as "still running" — an unfinished step has no duration yet, and pretending otherwise is how a
 * cycle-time chart ends up reassuring and wrong. What is still running shows in the bottleneck
 * report above instead, which is the honest split.
 *
 * A line that needs no inspection goes from clearance straight to dispatch. That is a step of its
 * own, listed only when there are such lines.
 */
export function buildSupplyCycleTimes(lines: SupplyChainLine[]): SupplyCycleTime[] {
  const steps: Array<[SupplyChainGate, SupplyChainGate]> = [];
  for (let index = 1; index < SUPPLY_CHAIN_GATES.length; index += 1) {
    const gate = SUPPLY_CHAIN_GATES[index];
    steps.push([SUPPLY_CHAIN_GATES[index - 1], gate]);
    if (gate === "di" && lines.some((line) => line.directPath)) steps.push(["mc", gate]);
  }

  return steps.map(([from, to]) => {
    const durations: number[] = [];
    for (const line of lines) {
      if (supplyGateAbove(line, to) !== from) continue;
      const fromDate =
        from === "ordered" ? line.poDate : line.firstAcceptedDateByGate?.[from];
      const toDate = line.firstAcceptedDateByGate?.[to];
      const days = daysBetween(fromDate, toDate);
      // Negative spans mean back-dated paperwork, not negative time; drop them rather than let
      // them pull a median below zero.
      if (days != null && days >= 0) durations.push(days);
    }
    return {
      from,
      to,
      label: `${SUPPLY_GATE_LABELS[from]} → ${SUPPLY_GATE_LABELS[to]}`,
      owner: SUPPLY_GATE_OWNER[to],
      sampleSize: durations.length,
      medianDays: median(durations),
      p90Days: percentile(durations, 90),
      worstDays: durations.length ? Math.max(...durations) : null,
    };
  });
}

/** The step costing the most time, by median. Null until at least one step is measurable. */
export function slowestSupplyStep(cycleTimes: SupplyCycleTime[]): SupplyCycleTime | null {
  const measured = cycleTimes.filter((step) => step.medianDays != null && step.sampleSize > 0);
  if (!measured.length) return null;
  return measured.reduce((worst, step) => (step.medianDays! > worst.medianDays! ? step : worst));
}

/* ── 4. Vendor scorecard ────────────────────────────────────────────────────────────────────── */

export interface SupplyVendorScore {
  vendorId: string;
  vendorName: string;
  lineCount: number;
  orderedValue: number;
  /** Value the client has finally accepted — the only revenue-recognisable figure here. */
  deliveredValue: number;
  /** deliveredValue ÷ orderedValue, as a percentage. */
  deliveredPct: number;
  /** Value bounced at inspection or GRN, as a share of what the vendor presented. */
  rejectionPct: number;
  rejectedValue: number;
  /** Value put to inspection and GRN and decided there. Zero means there is no share to speak of. */
  presentedValue: number;
  /** Median days from PO to material received at site. */
  medianLeadDays: number | null;
  /** Lines past their PO completion date with nothing received. */
  overdueLineCount: number;
  /** Lines received short, and lines received damaged: their quantities are in different units. */
  shortLineCount: number;
  damagedLineCount: number;
  blockingObservationCount: number;
}

const NO_VENDOR = "—";

/** Whose line it is, by id, so a vendor renamed since is still one vendor. */
export const supplyVendorKey = (line: Pick<SupplyChainLine, "vendorId" | "vendorName">): string =>
  line.vendorId || line.vendorName || NO_VENDOR;

/** What a vendor is called in a list: its name on any of its lines. */
export const supplyVendorName = (key: string, lines: readonly SupplyChainLine[]): string =>
  lines.find((line) => line.vendorName)?.vendorName ||
  (key === NO_VENDOR ? "No vendor named" : key);

/**
 * Vendor performance on the three things that actually matter: did they deliver, was it right
 * first time, and how long did it take.
 *
 * Rejection is measured against what the vendor *presented*, not against what was ordered — a
 * vendor who has delivered a tenth of a PO cleanly is not a 90%-rejection vendor, and ranking
 * them as one would be both wrong and unfair.
 */
export function buildSupplyVendorScores(
  lines: SupplyChainLine[],
  today: Date = new Date(),
): SupplyVendorScore[] {
  const byVendor = new Map<string, SupplyChainLine[]>();
  for (const line of lines) {
    const key = supplyVendorKey(line);
    const list = byVendor.get(key) ?? [];
    list.push(line);
    byVendor.set(key, list);
  }

  const scores: SupplyVendorScore[] = [];
  for (const [key, vendorLines] of byVendor) {
    let orderedValue = 0;
    let deliveredValue = 0;
    let rejectedValue = 0;
    let presentedValue = 0;
    let overdueLineCount = 0;
    let shortLineCount = 0;
    let damagedLineCount = 0;
    let blockingObservationCount = 0;
    const leadTimes: number[] = [];

    for (const line of vendorLines) {
      const rate = num(line.rate);
      const ordered = Math.max(0, num(line.orderedQty) - num(line.cancelledQty));
      orderedValue += ordered * rate;
      deliveredValue += num(line.acceptedQtyByGate.mvac) * rate;

      for (const gate of ["inspection", "grn"] as const) {
        const rejected = num(line.rejectedQtyByGate?.[gate]) * rate;
        rejectedValue += rejected;
        presentedValue += num(line.acceptedQtyByGate[gate]) * rate + rejected;
      }

      if (num(line.shortQty) > 0) shortLineCount += 1;
      if (num(line.damagedQty) > 0) damagedLineCount += 1;
      blockingObservationCount += num(line.blockingObservationCount);

      const lead = daysBetween(line.poDate, line.firstAcceptedDateByGate?.grn);
      if (lead != null && lead >= 0) leadTimes.push(lead);

      if (isSupplyLineOverdue(line, today)) overdueLineCount += 1;
    }

    scores.push({
      vendorId: key,
      vendorName: supplyVendorName(key, vendorLines),
      lineCount: vendorLines.length,
      orderedValue: round(orderedValue, 2),
      deliveredValue: round(deliveredValue, 2),
      deliveredPct: orderedValue > 0 ? Math.round((deliveredValue / orderedValue) * 100) : 0,
      rejectedValue: round(rejectedValue, 2),
      presentedValue: round(presentedValue, 2),
      rejectionPct: presentedValue > 0 ? Math.round((rejectedValue / presentedValue) * 100) : 0,
      medianLeadDays: median(leadTimes),
      overdueLineCount,
      shortLineCount,
      damagedLineCount,
      blockingObservationCount,
    });
  }

  // Biggest commitment first — that is the order a procurement head reviews vendors in.
  return scores.sort((a, b) => b.orderedValue - a.orderedValue);
}

/* ── 5. Exceptions ──────────────────────────────────────────────────────────────────────────── */

export type SupplyExceptionSeverity = "critical" | "warning";

export interface SupplyException {
  id: string;
  severity: SupplyExceptionSeverity;
  title: string;
  detail: string;
  /** The order lines behind it, so they can be listed. */
  lines: readonly SupplyChainLine[];
  lineCount: number;
  value: number;
  gate?: SupplyChainGate;
}

/** What waits for a decision at each gate, as its register calls it. */
const GATE_DOCUMENTS: Record<Exclude<SupplyChainGate, "ordered">, string> = {
  mc: "Manufacturing clearances",
  inspection: "Inspection calls",
  mdcc: "MDCCs",
  di: "Dispatch instructions",
  grn: "GRNs",
  mvac: "MVACs",
};

/**
 * The list to work through this morning.
 *
 * Ordered by severity then by value, because two exceptions of equal severity are not equally
 * urgent — the expensive one is. Every entry carries the money behind it for that reason.
 */
export function buildSupplyExceptions(
  lines: SupplyChainLine[],
  options: { today?: Date; stalledDays?: number } = {},
): SupplyException[] {
  const today = options.today ?? new Date();
  const stalledDays = Math.max(1, options.stalledDays ?? SUPPLY_STALLED_DAYS);
  const exceptions: SupplyException[] = [];

  /** Adds one, unless there are no such lines. `qty` is the part of a line that it is about. */
  const add = (
    exception: Omit<SupplyException, "lineCount" | "value">,
    qty: (line: SupplyChainLine) => number,
  ) => {
    if (!exception.lines.length) return;
    const value = exception.lines.reduce((sum, line) => sum + qty(line) * num(line.rate), 0);
    exceptions.push({ ...exception, lineCount: exception.lines.length, value: round(value, 2) });
  };

  // Overdue: the PO's own completion date has passed with nothing at site.
  add(
    {
      id: "po-overdue",
      severity: "critical",
      title: "Purchase orders past their completion date",
      detail: "Nothing received at site against these lines, and the PO date has passed.",
      lines: lines.filter((line) => isSupplyLineOverdue(line, today)),
    },
    (line) => qtyThrough(line, "ordered"),
  );

  // Blocking observations: Critical/Major punch items that stop the chain moving.
  add(
    {
      id: "blocking-observations",
      severity: "critical",
      title: "Open critical or major observations",
      detail: "Raised when an outcome was recorded, and not closed since. On an MVAC they hold back billing.",
      lines: lines.filter((line) => num(line.blockingObservationCount) > 0),
    },
    (line) => qtyThrough(line, line.directPath ? "mc" : "inspection"),
  );

  // Stalled work, per gate: presented and undecided for longer than the threshold.
  for (const gate of SUPPLY_CHAIN_GATES) {
    if (gate === "ordered") continue;
    const waited = (line: SupplyChainLine) => daysSince(line.oldestOpenDateByGate?.[gate], today) ?? 0;
    const stalled = lines.filter((line) => waited(line) >= stalledDays);
    const oldest = stalled.reduce((most, line) => Math.max(most, waited(line)), 0);
    add(
      {
        id: `stalled-${gate}`,
        severity: oldest >= stalledDays * 2 ? "critical" : "warning",
        title: `${GATE_DOCUMENTS[gate]} waiting ${stalledDays} days or more`,
        detail: `Waiting on: ${SUPPLY_GATE_OWNER[gate]}. The oldest has waited ${oldest} days.`,
        lines: stalled,
        gate,
      },
      (line) => num(line.inFlightQtyByGate?.[gate]),
    );
  }

  // Received with a discrepancy, which someone has to resolve with the vendor.
  add(
    {
      id: "grn-discrepancy",
      severity: "warning",
      title: "Receipts with a shortage or damage",
      detail: "Short or damaged quantity recorded at GRN, still to be settled with the vendor.",
      lines: lines.filter((line) => num(line.shortQty) > 0 || num(line.damagedQty) > 0),
    },
    (line) => num(line.shortQty) + num(line.damagedQty),
  );

  // Accepted by the client but never released for billing — money earned and not invoiced.
  add(
    {
      id: "mvac-accepted",
      severity: "warning",
      title: "Client-accepted and ready to bill",
      detail: "Material the client has signed for — confirm it has reached the billing hand-off.",
      lines: lines.filter(
        (line) => num(line.acceptedQtyByGate.mvac) > 0 && num(line.blockingObservationCount) === 0,
      ),
    },
    (line) => num(line.acceptedQtyByGate.mvac),
  );

  const order: Record<SupplyExceptionSeverity, number> = { critical: 0, warning: 1 };
  return exceptions.sort(
    (a, b) => order[a.severity] - order[b.severity] || b.value - a.value,
  );
}

/**
 * The exceptions that still hold when some registers could not be read. Without the GRNs every order
 * past its date looks undelivered, and without the observations every accepted line looks ready to
 * bill. `unread` names the gates that are missing.
 */
export const trustedSupplyExceptions = (
  exceptions: readonly SupplyException[],
  unread: ReadonlySet<string>,
): SupplyException[] =>
  exceptions.filter((exception) => {
    if (exception.id === "po-overdue") return !unread.has("grn");
    if (exception.id === "mvac-accepted") {
      return !["mdcc", "di", "grn", "mvac"].some((gate) => unread.has(gate));
    }
    return true;
  });

/* ── 6. Headline ────────────────────────────────────────────────────────────────────────────── */

export interface SupplyHeadline {
  lineCount: number;
  vendorCount: number;
  orderedValue: number;
  /** Value the client has accepted — delivered, in the only sense that counts. */
  deliveredValue: number;
  deliveredPct: number;
  /** Ordered but not yet client-accepted: the whole open book. */
  openValue: number;
  /** Of the open book, what is presented and sitting with somebody right now. */
  inFlightValue: number;
  /** Value bounced back for rework anywhere in the chain. */
  reworkValue: number;
  /** Median PO → site days, across lines that got there. */
  medianLeadDays: number | null;
}

export function buildSupplyHeadline(lines: SupplyChainLine[]): SupplyHeadline {
  let orderedValue = 0;
  let deliveredValue = 0;
  let inFlightValue = 0;
  let reworkValue = 0;
  const vendors = new Set<string>();
  const leadTimes: number[] = [];

  for (const line of lines) {
    const rate = num(line.rate);
    orderedValue += Math.max(0, num(line.orderedQty) - num(line.cancelledQty)) * rate;
    deliveredValue += num(line.acceptedQtyByGate.mvac) * rate;
    if (line.vendorId || line.vendorName) vendors.add(line.vendorId || line.vendorName || "");

    for (const gate of SUPPLY_CHAIN_GATES) {
      if (gate === "ordered") continue;
      inFlightValue += num(line.inFlightQtyByGate?.[gate]) * rate;
      reworkValue += num(line.rejectedQtyByGate?.[gate]) * rate;
    }

    const lead = daysBetween(line.poDate, line.firstAcceptedDateByGate?.grn);
    if (lead != null && lead >= 0) leadTimes.push(lead);
  }

  return {
    lineCount: lines.length,
    vendorCount: vendors.size,
    orderedValue: round(orderedValue, 2),
    deliveredValue: round(deliveredValue, 2),
    deliveredPct: orderedValue > 0 ? Math.round((deliveredValue / orderedValue) * 100) : 0,
    openValue: round(Math.max(0, orderedValue - deliveredValue), 2),
    inFlightValue: round(inFlightValue, 2),
    reworkValue: round(reworkValue, 2),
    medianLeadDays: median(leadTimes),
  };
}

/* ── CSV ────────────────────────────────────────────────────────────────────────────────────── */

/** Excel reads a leading =, +, - or @ as a formula, so those cells are prefixed with a quote. */
const csvCell = (value: unknown): string => {
  const text = String(value ?? "");
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (headers: string[], rows: Array<Array<unknown>>): string =>
  [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\n");

/** The line-level export: every PO line with what each gate has done to it. */
export function supplyLinesCsv(lines: SupplyChainLine[]): string {
  const headers = [
    "PO Number",
    "BOQ SL No",
    "Description",
    "Unit",
    "Vendor",
    "Rate",
    "Ordered Qty",
    "Ordered Value",
    ...SUPPLY_CHAIN_GATES.filter((gate) => gate !== "ordered").map(
      (gate) => `${SUPPLY_GATE_LABELS[gate]} Qty`,
    ),
    "Short Qty",
    "Damaged Qty",
    "Open Blocking Observations",
    "PO Date",
    "PO End Date",
  ];
  const rows = lines.map((line) => [
    line.poNumber,
    line.boqSlNo ?? "",
    line.itemDescription,
    line.unit,
    line.vendorName ?? "",
    num(line.rate),
    round(Math.max(0, num(line.orderedQty) - num(line.cancelledQty))),
    round(Math.max(0, num(line.orderedQty) - num(line.cancelledQty)) * num(line.rate), 2),
    ...SUPPLY_CHAIN_GATES.filter((gate) => gate !== "ordered").map((gate) =>
      round(num(line.acceptedQtyByGate[gate])),
    ),
    round(num(line.shortQty)),
    round(num(line.damagedQty)),
    num(line.blockingObservationCount),
    line.poDate ?? "",
    line.poEndDate ?? "",
  ]);
  return toCsv(headers, rows);
}

/** Maps a supply-ledger stage onto its chain gate, for callers flattening the workspaces. */
export const gateOfLedgerStage = (stage: SupplyLedgerStage): SupplyChainGate => stage;
