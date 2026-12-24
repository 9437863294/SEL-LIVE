/**
 * MVAC — the module's readings: where each certificate stands, what the register comes to, and which
 * GRNs brought the material that goes on one.
 *
 *   1. **Where a certificate is** is the stage it was last sent to (`workflowStepId`), the same field
 *      the stage pages list by, so a count here is always the number of certificates on that page.
 *      What it has *passed* is read from its history (`workflow-run-position.ts`).
 *
 *   2. **Quantity is kept by unit.** An MVAC says how much was jointly accepted, not what it is
 *      worth, and metres and numbers do not add up to anything. A quantity still to be decided is
 *      neither accepted nor refused.
 *
 * Pure — no Firebase, no React — so every rule is tested with `node --experimental-strip-types
 * --test`.
 */

import {
  supplyPoLineKey,
  type SupplyDocItem,
} from "./project-management-supply-ledger.ts";
import {
  addUnitTotals,
  isAwaitingDecision,
  supplyUnitTotals,
  type SupplyUnitTotal,
} from "./project-management-supply-register.ts";
import {
  workflowRunPosition,
  type WorkflowHistoryAction,
  type WorkflowStepLike,
} from "./workflow-run-position.ts";

/* ── Records, as loosely as they are actually stored ────────────────────────────────────────── */

export interface MvacDocLike {
  id: string;
  docNumber?: unknown;
  docDate?: unknown;
  decidedDate?: unknown;
  /** The supply-document status: Draft, Open, Partially Completed, Completed, Cancelled. */
  status?: unknown;
  vendorName?: unknown;
  createdAt?: unknown;
  /** The configured run, where one is in use. */
  history?: readonly WorkflowHistoryAction[];
  workflowStage?: unknown;
  workflowStepId?: unknown;
  /** The run's own verdict: In Progress, Completed, Rejected. */
  workflowStatus?: unknown;
  assignees?: readonly unknown[];
  deadline?: unknown;
}

export interface MvacItemLike {
  docId?: unknown;
  poId?: unknown;
  poLineId?: unknown;
  unit?: unknown;
  presentedQty?: unknown;
  acceptedQty?: unknown;
  /** Pending until its acceptance is recorded, then Accepted or Rejected. */
  status?: unknown;
}

/** A GRN line, as the picker reads it to say where material came from. */
export interface MvacGrnItemLike {
  docId?: unknown;
  poId?: unknown;
  poLineId?: unknown;
  acceptedQty?: unknown;
}

export interface MvacGrnDocLike {
  id: string;
  docNumber?: unknown;
  docDate?: unknown;
  decidedDate?: unknown;
  status?: unknown;
}

/** One GRN that delivered against a purchase-order line. */
export interface MvacGrnSource {
  grnNumber: string;
  /** When it was accepted at site, falling back to the GRN's own date. */
  date: string;
  qty: number;
}

/* ── Small helpers ──────────────────────────────────────────────────────────────────────────── */

const num = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

const text = (value: unknown): string => String(value ?? "").trim();

/**
 * A date out of Firestore, a form, or an export: a Timestamp-like `{seconds}`, an ISO string, a
 * number of milliseconds, or a Date. The register holds all four, written by different screens
 * over the years.
 */
export function mvacDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber;
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const seconds = (value as { seconds?: unknown }).seconds;
  if (typeof seconds === "number") {
    const fromSeconds = new Date(seconds * 1000);
    return Number.isNaN(fromSeconds.getTime()) ? null : fromSeconds;
  }
  return null;
}

/** The date a certificate counts as raised on: its own document date, else when it was created. */
export const mvacRaisedOn = (doc: MvacDocLike): Date | null =>
  mvacDate(doc.docDate) ?? mvacDate(doc.createdAt);

/** A draft holds no quantity and has not entered the run; a cancelled one has left it. */
export const isMvacLive = (doc: MvacDocLike): boolean => {
  const status = text(doc.status);
  return status !== "Draft" && status !== "Cancelled";
};

/** How many stages of the run a certificate has passed, up to the first it has not. */
export const mvacStagePosition = (
  doc: MvacDocLike,
  steps: readonly WorkflowStepLike[],
): number => workflowRunPosition(doc.history ?? [], steps);

/* ── Where a certificate stands ─────────────────────────────────────────────────────────────── */

export type MvacPlace =
  | { kind: "draft" }
  | { kind: "cancelled" }
  /** Turned down at a stage. It still holds its quantity until it is cancelled on the register. */
  | { kind: "rejected" }
  /** On a stage's page, waiting for the people there. */
  | { kind: "stage"; index: number }
  /** At a stage since taken out of the workflow, so on no page at all. */
  | { kind: "stranded"; stage: string }
  /** Past the last stage. */
  | { kind: "through" }
  /** Never sent through stages: raised while none were configured. */
  | { kind: "register" };

export function mvacPlace(doc: MvacDocLike, steps: readonly WorkflowStepLike[]): MvacPlace {
  const status = text(doc.status);
  if (status === "Draft") return { kind: "draft" };
  if (status === "Cancelled") return { kind: "cancelled" };
  const run = text(doc.workflowStatus);
  if (run === "Rejected") return { kind: "rejected" };
  if (run === "Completed") return { kind: "through" };
  const stepId = text(doc.workflowStepId);
  if (!stepId) return { kind: "register" };
  const index = steps.findIndex((step) => String(step.id) === stepId);
  return index >= 0 ? { kind: "stage", index } : { kind: "stranded", stage: text(doc.workflowStage) };
}

/** The same in words, for a column headed "Stage". */
export function mvacPlaceText(place: MvacPlace, steps: readonly WorkflowStepLike[]): string {
  switch (place.kind) {
    case "stage":
      return steps[place.index]?.name ?? "—";
    case "stranded":
      return place.stage ? `${place.stage}, no longer a stage` : "A stage that was removed";
    case "through":
      return "Through every stage";
    case "rejected":
      return "Rejected";
    case "register":
      return "No stages";
    default:
      return "—";
  }
}

/** Raised, and what was accepted on it not recorded yet: nothing on it can be billed. */
export const isMvacUnrecorded = (doc: MvacDocLike): boolean => isAwaitingDecision(text(doc.status));

/* ── Where material came from ───────────────────────────────────────────────────────────────── */

/**
 * Every GRN that delivered against each purchase-order line, newest first.
 *
 * Cancelled GRNs are left out — material on a cancelled receipt was never accepted at site, so
 * quoting it beside an MVAC line would claim a delivery that did not happen.
 */
export function mvacGrnSourcesByLine(
  grnItems: readonly MvacGrnItemLike[] = [],
  grnDocs: readonly MvacGrnDocLike[] = [],
): Map<string, MvacGrnSource[]> {
  const docsById = new Map(grnDocs.map((entry) => [entry.id, entry]));
  const out = new Map<string, MvacGrnSource[]>();

  for (const item of grnItems) {
    const qty = num(item?.acceptedQty);
    if (qty <= 0) continue;
    const doc = docsById.get(text(item?.docId));
    if (!doc || text(doc.status) === "Cancelled") continue;

    const key = supplyPoLineKey(text(item?.poId), text(item?.poLineId));
    const source: MvacGrnSource = {
      grnNumber: text(doc.docNumber) || "—",
      date: text(doc.decidedDate) || text(doc.docDate),
      qty,
    };
    const list = out.get(key);
    if (list) list.push(source);
    else out.set(key, [source]);
  }

  for (const list of out.values()) {
    list.sort((a, b) => b.date.localeCompare(a.date) || a.grnNumber.localeCompare(b.grnNumber));
  }
  return out;
}

/* ── What the register comes to ─────────────────────────────────────────────────────────────── */

export interface MvacStageReading {
  id: string;
  name: string;
  /** Certificates on this stage's page, whoever they are with. */
  waiting: number;
  /** What they submit, by unit. */
  waitingTotals: SupplyUnitTotal[];
  /** Certificates that have passed this stage, whether or not they went further. */
  cleared: number;
}

export interface MvacMonthReading {
  /** `YYYY-MM`, so the series sorts without parsing the label. */
  key: string;
  label: string;
  raised: number;
  /** Lines accepted, in whole or in part, in the month their acceptance was recorded. */
  acceptedLines: number;
  /** What was accepted on them; adds up only where the register has one unit. */
  acceptedQty: number;
}

export interface MvacDashboardReading {
  /** Certificates that hold quantity: everything but drafts and cancellations. */
  count: number;
  drafts: number;
  cancelled: number;
  /** At a stage, waiting for the people there. */
  inWorkflow: number;
  /** Turned down at a stage and not cancelled: their quantity is still held. */
  rejected: number;
  /** At a stage that is no longer in the workflow. */
  stranded: number;
  /** Past every stage; or, never sent through any, with its acceptance recorded. */
  completed: number;
  /** Not at a stage any more, or never was, and the accepted quantity still to be recorded. */
  unrecorded: number;
  /** At a stage past the time it allows. */
  overdue: number;
  /** At a stage with nobody to act on it. */
  unowned: number;
  lines: number;
  /** What was submitted, accepted and not accepted, by unit. */
  totals: SupplyUnitTotal[];
  /** Distinct purchase orders with material on a live certificate. */
  orders: number;
  stages: MvacStageReading[];
  months: MvacMonthReading[];
  /** Days since the oldest certificate still to be finished was raised; null when none is. */
  oldestWaitingDays: number | null;
}

const monthKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The items of each certificate, by its id. */
export function mvacItemsByDoc(items: readonly MvacItemLike[]): Map<string, MvacItemLike[]> {
  const byDoc = new Map<string, MvacItemLike[]>();
  for (const item of items) {
    const docId = text(item?.docId);
    if (!docId) continue;
    const list = byDoc.get(docId);
    if (list) list.push(item);
    else byDoc.set(docId, [item]);
  }
  return byDoc;
}

/** What a certificate submits and what was accepted on it, by unit. */
export const mvacDocTotals = (items: readonly MvacItemLike[] = []): SupplyUnitTotal[] =>
  supplyUnitTotals(items as unknown as SupplyDocItem[]);

/**
 * Everything the dashboard and the summary show, read off the register in one pass.
 *
 * `now` is a parameter rather than `new Date()` so the month series and the waiting ages are
 * reproducible in a test.
 */
export function summariseMvacRegister({
  docs,
  items,
  steps,
  now,
  months = 6,
}: {
  docs: readonly MvacDocLike[];
  items: readonly MvacItemLike[];
  steps: readonly WorkflowStepLike[];
  now: Date;
  months?: number;
}): MvacDashboardReading {
  // The months to report, oldest first, built from `now` so a month with no certificates still
  // appears as a gap in the series rather than vanishing from it.
  const monthByKey = new Map<string, MvacMonthReading>();
  for (let back = months - 1; back >= 0; back -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const key = monthKey(date);
    monthByKey.set(key, {
      key,
      label: `${MONTH_LABELS[date.getMonth()]} ${String(date.getFullYear()).slice(2)}`,
      raised: 0,
      acceptedLines: 0,
      acceptedQty: 0,
    });
  }
  const monthOf = (date: Date | null) => (date ? monthByKey.get(monthKey(date)) : undefined);

  const stages: MvacStageReading[] = steps.map((step) => ({
    id: String(step.id),
    name: step.name,
    waiting: 0,
    waitingTotals: [],
    cleared: 0,
  }));
  const reading: MvacDashboardReading = {
    count: 0,
    drafts: 0,
    cancelled: 0,
    inWorkflow: 0,
    rejected: 0,
    stranded: 0,
    completed: 0,
    unrecorded: 0,
    overdue: 0,
    unowned: 0,
    lines: 0,
    totals: [],
    orders: 0,
    stages,
    months: [...monthByKey.values()],
    oldestWaitingDays: null,
  };

  const itemsByDoc = mvacItemsByDoc(items);
  const orders = new Set<string>();

  for (const doc of docs) {
    const place = mvacPlace(doc, steps);
    if (place.kind === "draft") {
      reading.drafts += 1;
      continue;
    }
    if (place.kind === "cancelled") {
      reading.cancelled += 1;
      continue;
    }

    const own = itemsByDoc.get(doc.id) ?? [];
    const totals = mvacDocTotals(own);
    reading.count += 1;
    reading.lines += own.length;
    reading.totals = addUnitTotals([reading.totals, totals]);
    for (const item of own) if (text(item.poId)) orders.add(text(item.poId));

    const passed = Math.min(mvacStagePosition(doc, steps), stages.length);
    for (let index = 0; index < passed; index += 1) stages[index].cleared += 1;

    const isUnrecorded = isMvacUnrecorded(doc);
    if (place.kind === "stage") {
      const stage = stages[place.index];
      stage.waiting += 1;
      stage.waitingTotals = addUnitTotals([stage.waitingTotals, totals]);
      reading.inWorkflow += 1;
      const deadline = mvacDate(doc.deadline);
      if (deadline && deadline.getTime() < now.getTime()) reading.overdue += 1;
      if (!doc.assignees?.length) reading.unowned += 1;
    } else if (place.kind === "stranded") {
      reading.stranded += 1;
    } else if (place.kind === "rejected") {
      reading.rejected += 1;
    } else {
      if (place.kind === "through" || !isUnrecorded) reading.completed += 1;
      if (isUnrecorded) reading.unrecorded += 1;
    }

    const raised = mvacRaisedOn(doc);
    // A rejected certificate waits for nobody, and neither does one that is recorded and through.
    const isWaiting =
      place.kind === "stage" || place.kind === "stranded" || (place.kind !== "rejected" && isUnrecorded);
    if (raised && isWaiting) {
      const days = Math.max(0, Math.floor((now.getTime() - raised.getTime()) / DAY_MS));
      reading.oldestWaitingDays = Math.max(reading.oldestWaitingDays ?? 0, days);
    }

    const raisedMonth = monthOf(raised);
    if (raisedMonth) raisedMonth.raised += 1;
    const accepted = own.filter((item) => num(item.acceptedQty) > 0);
    const acceptedMonth = accepted.length ? monthOf(mvacDate(doc.decidedDate) ?? raised) : undefined;
    if (acceptedMonth) {
      acceptedMonth.acceptedLines += accepted.length;
      for (const item of accepted) acceptedMonth.acceptedQty += num(item.acceptedQty);
    }
  }

  reading.orders = orders.size;
  return reading;
}
