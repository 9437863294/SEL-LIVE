/**
 * JMC — the dashboard's readings.
 *
 * Every figure here is derived from the same register the JMC log reads, with the same arithmetic:
 * a line's value is its stored `totalAmount` when it has one and `qty × rate` when it does not, and
 * certified value counts the certified quantity only. The log computed that inline; the dashboard
 * must not arrive at a different total for the same certificates, so it lives here once and both
 * read it.
 *
 * Where a certificate "is" is the step it was last sent to (`currentStepId`), the field the stage
 * pages list by, so a count here is always the number of certificates on that page. What it has
 * *passed* is read from its history: a step is done when the history holds an approving action naming
 * it. Certificates old enough to carry no step fall back to that history.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { hasNobodyToAct, type AssignablePerson } from "./workflow-assign.ts";
import { approvedStepNames, workflowRunPosition } from "./workflow-run-position.ts";

/** The actions that complete a workflow step. Matches the JMC log's own list. */
export const JMC_APPROVE_ACTIONS: readonly string[] = ["Approve", "Complete", "Verified"];

export interface JmcValueItem {
  rate?: unknown;
  certifiedQty?: unknown;
  executedQty?: unknown;
  totalAmount?: unknown;
}

export interface JmcHistoryAction {
  stepName?: unknown;
  action?: unknown;
  timestamp?: unknown;
}

export interface JmcRegisterEntry {
  id: string;
  jmcNo?: unknown;
  jmcDate?: unknown;
  createdAt?: unknown;
  items?: readonly JmcValueItem[];
  history?: readonly JmcHistoryAction[];
  /** Pending, In Progress, Completed, Rejected: as the stage screen sets it. */
  status?: unknown;
  /** The name of the step it is at, or how it ended. */
  stage?: unknown;
  currentStepId?: unknown;
  /** The people it waits for, by user id. */
  assignees?: readonly unknown[];
  /** When the step it is at is due. */
  deadline?: unknown;
}

export interface JmcWorkflowStepLike {
  id: string;
  name: string;
}

const num = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * A date out of Firestore, a form, or an export.
 *
 * The register holds all three shapes — a Timestamp-like `{seconds}`, an ISO string and a Date —
 * because entries have been written by different screens over time.
 */
export function jmcDate(value: unknown): Date | null {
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

/** The date a certificate counts as raised on: its own JMC date, else when it was created. */
export const jmcRaisedOn = (entry: JmcRegisterEntry): Date | null =>
  jmcDate(entry.jmcDate) ?? jmcDate(entry.createdAt);

/**
 * A certificate's value, and the part of it that has been certified.
 *
 * `totalAmount` wins when the line carries one — it is what the entry screen stored and what the
 * printed certificate shows. Without it the line is valued at its certified quantity, falling back
 * to the executed quantity, times its rate. Certified value never falls back: an executed quantity
 * nobody has certified is worth nothing yet.
 */
export function jmcTotals(items: readonly JmcValueItem[] = []): {
  total: number;
  certified: number;
} {
  let total = 0;
  let certified = 0;
  for (const item of items) {
    const rate = num(item?.rate);
    const explicit = item?.totalAmount;
    const hasExplicit = explicit !== undefined && explicit !== null && explicit !== "";
    total += hasExplicit
      ? num(explicit)
      : num(item?.certifiedQty ?? item?.executedQty) * rate;
    certified += num(item?.certifiedQty) * rate;
  }
  return { total, certified };
}

/**
 * The step names a certificate's history has an approving action for.
 *
 * The rule itself now lives in `workflow-run-position.ts`, because MVAC's certificates travel a
 * configured run of the same shape and the two must not drift apart. These names stay so the JMC
 * screens and their tests keep reading it as they always have.
 */
export const jmcApprovedSteps = (history: readonly JmcHistoryAction[] = []): Set<string> =>
  approvedStepNames(history, JMC_APPROVE_ACTIONS);

/**
 * How far through the run a certificate is: the index of the first step it has not completed, or
 * `steps.length` once every step is done.
 *
 * Steps are checked in order rather than counted, so a certificate that skipped a step — possible
 * when the workflow was reconfigured after it was raised — reports the earliest gap rather than
 * claiming the progress of the latest action on it.
 */
export const jmcStageIndex = (
  entry: JmcRegisterEntry,
  steps: readonly JmcWorkflowStepLike[],
): number => workflowRunPosition(entry.history ?? [], steps, JMC_APPROVE_ACTIONS);

/* ── Where a certificate stands ─────────────────────────────────────────────────────────────── */

export type JmcPlace =
  /** On a stage's page, waiting for the people there. */
  | { kind: "stage"; index: number }
  /** At a stage since taken out of the workflow, so on no page at all. */
  | { kind: "removed"; stage: string }
  /** Past the last stage. */
  | { kind: "through" }
  /** Turned down, or cancelled: it is on no desk and counts towards nothing. */
  | { kind: "rejected" }
  /** No stages are configured, so there is nowhere to be. */
  | { kind: "none" };

export function jmcPlace(entry: JmcRegisterEntry, steps: readonly JmcWorkflowStepLike[]): JmcPlace {
  const status = String(entry.status ?? "").trim().toLowerCase();
  if (status === "rejected" || status === "cancelled") return { kind: "rejected" };
  if (status === "completed" || status === "certified") return { kind: "through" };
  const stepId = String(entry.currentStepId ?? "").trim();
  if (stepId) {
    const index = steps.findIndex((step) => String(step.id) === stepId);
    if (index >= 0) return { kind: "stage", index };
    return steps.length ? { kind: "removed", stage: String(entry.stage ?? "").trim() } : { kind: "none" };
  }
  if (!steps.length) return { kind: "none" };
  const index = jmcStageIndex(entry, steps);
  return index < steps.length ? { kind: "stage", index } : { kind: "through" };
}

export interface JmcStageReading {
  id: string;
  name: string;
  /** Certificates sitting at this step, waiting for it to be actioned. */
  waiting: number;
  /** Certificates that have completed this step, whether or not they went further. */
  cleared: number;
  /** Σ value of the certificates waiting here. */
  waitingValue: number;
}

export interface JmcMonthReading {
  /** `YYYY-MM`, so the series sorts without parsing the label. */
  key: string;
  label: string;
  raised: number;
  certifiedValue: number;
}

export interface JmcDashboardReading {
  /** Every certificate raised, the rejected included. */
  count: number;
  /** Certificates that have cleared every configured step. */
  completed: number;
  /** Raised and not yet through the run. */
  inProgress: number;
  /** Turned down: out of every other figure but `count` and the month they were raised in. */
  rejected: number;
  totalValue: number;
  certifiedValue: number;
  stages: JmcStageReading[];
  months: JmcMonthReading[];
  /** Days the longest-waiting unfinished certificate has been open; null when none are. */
  oldestWaitingDays: number | null;
}

export interface JmcQuantityCheck {
  /** The BOQ quantity still uncertified before this certificate. */
  balance: number;
  /** How far past the balance this entry goes; 0 when it is within it. */
  excess: number;
  over: boolean;
  /** The BOQ line records no quantity, so there is nothing to measure against. */
  unchecked: boolean;
}

/** Below anything measured (quantities have three decimals), above what 0.3 − 0.2 is out by. */
const QTY_TOLERANCE = 1e-6;

/**
 * Whether an executed quantity fits what is left of its BOQ line.
 *
 * A JMC measures work against a contract line, and the line can only ever be certified up to its
 * own quantity — what previous certificates already took is gone. The entry screen had no such
 * check, so a line could be over-measured and only caught downstream, after certification.
 *
 * A line with no recorded BOQ quantity is reported as `unchecked` rather than as over or within:
 * a provisional or lot line genuinely has nothing to measure against, and claiming otherwise in
 * either direction would be a guess.
 */
export function jmcQuantityCheck({
  executedQty,
  boqQty,
  totalCertifiedQty,
}: {
  executedQty: unknown;
  boqQty: unknown;
  totalCertifiedQty: unknown;
}): JmcQuantityCheck {
  const boq = num(boqQty);
  if (boq <= 0) return { balance: 0, excess: 0, over: false, unchecked: true };

  const left = boq - num(totalCertifiedQty);
  const balance = left > QTY_TOLERANCE ? left : 0;
  const beyond = num(executedQty) - balance;
  const excess = beyond > QTY_TOLERANCE ? beyond : 0;
  return { balance, excess, over: excess > 0, unchecked: false };
}

/**
 * "₹48,000", "₹18.40 L", "₹3.20 Cr" — lakh and crore, the way these amounts are spoken here.
 *
 * Written out rather than imported from `work-dashboard.ts`, which has the same formatter: that
 * module is large and unrelated, and importing it would pull all of it into the JMC bundle.
 */
export function formatJmcAmount(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  if (abs >= 1_00_00_000) return `${sign}₹${(abs / 1_00_00_000).toFixed(2)} Cr`;
  if (abs >= 1_00_000) return `${sign}₹${(abs / 1_00_000).toFixed(2)} L`;
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}

/** The same without the zeros that say nothing, "₹2.4 Cr", "₹60 L": a chart's axis has little room. */
export const shortJmcAmount = (value: number): string => formatJmcAmount(value).replace(/\.?0+(?= )/, "");

const monthKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Everything the dashboard shows, read off the register in one pass.
 *
 * `now` is a parameter rather than `new Date()` so the month series and the waiting ages are
 * reproducible in a test.
 */
export function summariseJmcRegister({
  entries,
  steps,
  now,
  months = 6,
}: {
  entries: readonly JmcRegisterEntry[];
  steps: readonly JmcWorkflowStepLike[];
  now: Date;
  months?: number;
}): JmcDashboardReading {
  const stages: JmcStageReading[] = steps.map((step) => ({
    id: String(step.id),
    name: step.name,
    waiting: 0,
    cleared: 0,
    waitingValue: 0,
  }));

  // The months to report, oldest first, built from `now` so a month with no certificates still
  // appears as a gap in the series rather than vanishing from it.
  const monthSlots: JmcMonthReading[] = [];
  for (let back = months - 1; back >= 0; back -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
    monthSlots.push({
      key: monthKey(date),
      label: `${MONTH_LABELS[date.getMonth()]} ${String(date.getFullYear()).slice(2)}`,
      raised: 0,
      certifiedValue: 0,
    });
  }
  const monthsByKey = new Map(monthSlots.map((slot) => [slot.key, slot]));

  let completed = 0;
  let rejected = 0;
  let totalValue = 0;
  let certifiedValue = 0;
  let oldestWaitingDays: number | null = null;

  for (const entry of entries) {
    const { total, certified } = jmcTotals(lineItems(entry));
    const place = jmcPlace(entry, steps);
    const isRejected = place.kind === "rejected";
    if (isRejected) {
      rejected += 1;
    } else {
      totalValue += total;
      certifiedValue += certified;
    }
    if (place.kind === "through") completed += 1;

    const passed = jmcStageIndex(entry, steps);
    for (let cleared = 0; cleared < passed && cleared < stages.length; cleared += 1) {
      stages[cleared]!.cleared += 1;
    }
    if (place.kind === "stage") {
      stages[place.index]!.waiting += 1;
      stages[place.index]!.waitingValue += total;
    }

    const raised = jmcRaisedOn(entry);
    if (raised) {
      const slot = monthsByKey.get(monthKey(raised));
      if (slot) {
        slot.raised += 1;
        if (!isRejected) slot.certifiedValue += certified;
      }
      if (place.kind !== "through" && !isRejected) {
        const age = Math.floor((now.getTime() - raised.getTime()) / DAY_MS);
        if (age >= 0 && (oldestWaitingDays === null || age > oldestWaitingDays)) {
          oldestWaitingDays = age;
        }
      }
    }
  }

  return {
    count: entries.length,
    completed,
    inProgress: entries.length - completed - rejected,
    rejected,
    totalValue,
    certifiedValue,
    stages,
    months: monthSlots,
    oldestWaitingDays,
  };
}

/* ── Analytics — what the dashboard's charts read ───────────────────────────────────────────── */

/*
 * The dashboard is figures and charts, not a run of stage cards and a list of certificates (the
 * user, 2026-12-03: "jmc dashboard should show dashboard not just links and cards"). These readings
 * feed its charts. They follow the register's own arithmetic (jmcTotals, jmcPlace) so a figure here
 * never disagrees with the JMC log: a rejected certificate is out of the pipeline, counted on its own.
 */

/** A certificate as the analytics read it. */
export type JmcAnalyticsEntry = JmcRegisterEntry;

/** One bar of the certification pipeline. */
export interface JmcPipelineBar {
  /** The workflow step's id, "removed" for a step no longer there, or "done" for through every step. */
  key: string;
  /** The step's name, "No longer a stage" or "Completed". */
  label: string;
  kind: "waiting" | "done";
  count: number;
  /** Σ value of those certificates (jmcTotals().total). */
  value: number;
}

/** Measured and certified value for one scope. */
export interface JmcScopeBar {
  key: string;
  /** The scope as written on the lines ("Civil", "Switchyard"), "No scope", or "Other". */
  label: string;
  /** Σ line value (jmcTotals per line) over live certificates. */
  measured: number;
  /** Σ certified value (certified quantity × rate). */
  certified: number;
  /** Live certificates with at least one line in this scope. */
  count: number;
}

/** Open certificates by how long ago they were raised. */
export interface JmcAgeingBucket {
  key: string;
  /** "0–7 days", "8–15 days", … "Over 90 days". */
  label: string;
  count: number;
  value: number;
}

/** How long certificates take at one workflow step. */
export interface JmcStageTime {
  id: string;
  name: string;
  /** Mean days from reaching this step to clearing it, over those that cleared it; null when none. */
  averageDays: number | null;
  /** How many certificates the mean is taken over. */
  cleared: number;
  /** Live certificates waiting at this step now. */
  waiting: number;
}

export interface JmcAnalytics {
  /** Every certificate raised except the rejected. */
  liveCount: number;
  /** Σ value of live certificates. */
  measuredValue: number;
  /** Σ certified value of live certificates. */
  certifiedValue: number;
  /** certified ÷ measured as a percentage, one decimal; null when nothing is measured. */
  certifiedPct: number | null;
  /** Live certificates not yet through every step. */
  openCount: number;
  openValue: number;
  /** Live certificates through every step, and Σ value of them. */
  completedCount: number;
  completedValue: number;
  /** At a stage whose time has run out. One at a stage since removed is counted there instead. */
  overdueCount: number;
  /** At a stage, with nobody to act on them. */
  unownedCount: number;
  /** At a stage that is no longer in the workflow, so on no stage's page. */
  removedCount: number;
  /** Days the oldest open certificate has been waiting since it was raised; null when none. */
  oldestOpenDays: number | null;
  rejectedCount: number;
  rejectedValue: number;
  /**
   * One bar per configured step (waiting there), one for the certificates at a step since removed when
   * there are any, then the "done" bar. Empty with no workflow.
   */
  pipeline: JmcPipelineBar[];
  /** What the scope bars group by: Scope 2 when live lines carry two or more, else Scope 1. */
  scopeField: "Scope 2" | "Scope 1";
  /** Largest measured first; at most eight, the rest folded into "Other". */
  byScope: JmcScopeBar[];
  /** Always all six buckets, in age order, zeros included. */
  ageing: JmcAgeingBucket[];
  /** One per configured step, in workflow order. */
  stageTimes: JmcStageTime[];
}

/** The ageing buckets, youngest first; a certificate goes in the first whose `maxDays` it is within. */
const AGEING_BUCKETS: ReadonlyArray<{ key: string; label: string; maxDays: number }> = [
  { key: "0-7", label: "0–7 days", maxDays: 7 },
  { key: "8-15", label: "8–15 days", maxDays: 15 },
  { key: "16-30", label: "16–30 days", maxDays: 30 },
  { key: "31-60", label: "31–60 days", maxDays: 60 },
  { key: "61-90", label: "61–90 days", maxDays: 90 },
  { key: "90+", label: "Over 90 days", maxDays: Number.POSITIVE_INFINITY },
];

/** How many scopes keep a bar of their own; the rest share one "Other" bar. */
const SCOPE_BAR_LIMIT = 8;

/**
 * A line's scope, read tolerantly. The entry screen writes `scope1`/`scope2`, older lines carry the
 * spreadsheet's "Scope 1"/"Scope 2", and some imports wrote "Scope.2" — any key whose lowercase
 * form, with spaces and dots removed, is `scope1`/`scope2` counts. The same rule as
 * `readLooseScope` in civil-execution.ts, written out so this module stays self-contained.
 */
const lineScope = (item: Record<string, unknown>, which: 1 | 2): string => {
  const needle = `scope${which}`;
  const key = Object.keys(item).find(
    (candidate) => candidate.toLowerCase().replace(/\s+|\./g, "") === needle,
  );
  const value = key ? item[key] : undefined;
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
};

/** A certificate's lines that are objects at all — a hand-edited document can hold nulls. */
const lineItems = (entry: JmcRegisterEntry): Array<JmcValueItem & Record<string, unknown>> => {
  const items: readonly unknown[] = Array.isArray(entry.items) ? entry.items : [];
  return items.filter(
    (item): item is JmcValueItem & Record<string, unknown> => Boolean(item) && typeof item === "object",
  );
};

/**
 * When each step was last approved, by step name (trimmed), from a certificate's history. The same
 * actions and the same name matching as `jmcApprovedSteps`; the latest approval wins, because a step
 * that was sent back and approved again was cleared the second time.
 */
export const jmcApprovalTimes = (history: readonly JmcHistoryAction[] = []): Map<string, Date> => {
  const times = new Map<string, Date>();
  for (const action of history) {
    if (!JMC_APPROVE_ACTIONS.includes(String(action?.action ?? ""))) continue;
    const step = String(action?.stepName ?? "").trim();
    const at = jmcDate(action?.timestamp);
    if (!step || !at) continue;
    const previous = times.get(step);
    if (!previous || at.getTime() > previous.getTime()) times.set(step, at);
  }
  return times;
};

/** The earliest moment a certificate's history records anything. */
const earliestHistoryTime = (history: readonly JmcHistoryAction[] = []): Date | null => {
  let earliest: Date | null = null;
  for (const action of history) {
    const at = jmcDate(action?.timestamp);
    if (at && (!earliest || at.getTime() < earliest.getTime())) earliest = at;
  }
  return earliest;
};

/**
 * Everything the dashboard's charts read, in one pass over the register.
 *
 * - **Rejected** certificates are out of every figure but their own count and value.
 * - **Pipeline** — where the live ones sit: waiting at each step, or through every step.
 * - **By scope** — measured and certified value per scope, grouped by Scope 2 when the register
 *   spans more than one, otherwise by Scope 1 (a register that is all "Civil" says nothing by
 *   Scope 2).
 * - **Ageing** — open certificates by days since they were raised. A JMC date in the future (a
 *   typing slip) counts as raised today rather than vanishing from the chart.
 * - **Stage times** — for each step, the mean days from reaching it to clearing it. A step is
 *   reached when the one before it was last approved (the first step: when the certificate was
 *   created); a step approved before it was reached — possible after the workflow was reordered —
 *   gives no sample rather than a negative one.
 *
 * `now` is a parameter so ages, overdue counts and buckets are reproducible in a test.
 */
export function analyseJmcRegister({
  entries,
  steps,
  now,
  people = [],
}: {
  entries: readonly JmcAnalyticsEntry[];
  steps: readonly JmcWorkflowStepLike[];
  now: Date;
  /** The directory: a JMC whose people have all left waits with nobody as well. */
  people?: readonly AssignablePerson[];
}): JmcAnalytics {
  const nowMs = now.getTime();
  const stepNames = steps.map((step) => String(step.name ?? "").trim());

  let liveCount = 0;
  let measuredValue = 0;
  let certifiedValue = 0;
  let openCount = 0;
  let openValue = 0;
  let completedCount = 0;
  let completedValue = 0;
  let overdueCount = 0;
  let unownedCount = 0;
  const removed: JmcPipelineBar = {
    key: "removed",
    label: "No longer a stage",
    kind: "waiting",
    count: 0,
    value: 0,
  };
  let oldestOpenDays: number | null = null;
  let rejectedCount = 0;
  let rejectedValue = 0;

  const pipeline: JmcPipelineBar[] =
    steps.length === 0
      ? []
      : [
          ...steps.map(
            (step): JmcPipelineBar => ({
              key: String(step.id),
              label: step.name,
              kind: "waiting",
              count: 0,
              value: 0,
            }),
          ),
          { key: "done", label: "Completed", kind: "done", count: 0, value: 0 },
        ];

  const ageing: JmcAgeingBucket[] = AGEING_BUCKETS.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    count: 0,
    value: 0,
  }));

  const stageSamples = steps.map(() => [] as number[]);
  const stageWaiting = steps.map(() => 0);

  const live: JmcAnalyticsEntry[] = [];

  for (const entry of entries) {
    const { total, certified } = jmcTotals(lineItems(entry));

    const place = jmcPlace(entry, steps);

    if (place.kind === "rejected") {
      rejectedCount += 1;
      rejectedValue += total;
      continue;
    }

    live.push(entry);
    liveCount += 1;
    measuredValue += total;
    certifiedValue += certified;

    if (place.kind === "through") {
      completedCount += 1;
      completedValue += total;
      const done = pipeline[steps.length];
      if (done) {
        done.count += 1;
        done.value += total;
      }
    } else {
      openCount += 1;
      openValue += total;

      if (place.kind === "stage") {
        const waiting = pipeline[place.index]!;
        waiting.count += 1;
        waiting.value += total;
        stageWaiting[place.index] = (stageWaiting[place.index] ?? 0) + 1;
        if (hasNobodyToAct(entry.assignees, people)) unownedCount += 1;
        const due = jmcDate(entry.deadline);
        if (due && due.getTime() < nowMs) overdueCount += 1;
      } else if (place.kind === "removed") {
        removed.count += 1;
        removed.value += total;
      }

      const raised = jmcRaisedOn(entry);
      if (raised) {
        const age = Math.floor((nowMs - raised.getTime()) / DAY_MS);
        if (age >= 0 && (oldestOpenDays === null || age > oldestOpenDays)) oldestOpenDays = age;
        const days = Math.max(0, age);
        const bucketIndex = AGEING_BUCKETS.findIndex((bucket) => days <= bucket.maxDays);
        const bucket = ageing[bucketIndex === -1 ? ageing.length - 1 : bucketIndex]!;
        bucket.count += 1;
        bucket.value += total;
      }
    }

    // Stage times: every live certificate that cleared a step contributes, finished or not.
    if (steps.length > 0) {
      const approvals = jmcApprovalTimes(entry.history ?? []);
      let entered: Date | null =
        jmcDate(entry.createdAt) ?? earliestHistoryTime(entry.history ?? []) ?? jmcRaisedOn(entry);
      for (let step = 0; step < steps.length; step += 1) {
        const cleared = approvals.get(stepNames[step]!) ?? null;
        if (entered && cleared) {
          const days = (cleared.getTime() - entered.getTime()) / DAY_MS;
          if (days >= 0) stageSamples[step]!.push(days);
        }
        entered = cleared;
      }
    }
  }

  /* ── By scope ── */

  // Scope 2 only separates something when the live lines carry at least two of its values.
  const scope2Values = new Set<string>();
  for (const entry of live) {
    for (const item of lineItems(entry)) {
      const value = lineScope(item, 2).toLowerCase();
      if (value) scope2Values.add(value);
    }
  }
  const scopeField: JmcAnalytics["scopeField"] = scope2Values.size >= 2 ? "Scope 2" : "Scope 1";
  const which = scopeField === "Scope 2" ? 2 : 1;

  const groups = new Map<string, JmcScopeBar & { entryIds: Set<string> }>();
  live.forEach((entry, position) => {
    // An id is what makes "distinct certificates" countable; a document always has one, but a
    // fabricated entry might not, so its position stands in.
    const entryId = entry.id || `#${position}`;
    for (const item of lineItems(entry)) {
      const scope = lineScope(item, which);
      const key = scope ? `scope:${scope.toLowerCase()}` : "none";
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          label: scope || "No scope",
          measured: 0,
          certified: 0,
          count: 0,
          entryIds: new Set<string>(),
        };
        groups.set(key, group);
      }
      const { total, certified } = jmcTotals([item]);
      group.measured += total;
      group.certified += certified;
      group.entryIds.add(entryId);
    }
  });

  const sorted = [...groups.values()].sort(
    (a, b) => b.measured - a.measured || a.label.localeCompare(b.label),
  );
  const kept = sorted.slice(0, SCOPE_BAR_LIMIT);
  const folded = sorted.slice(SCOPE_BAR_LIMIT);
  const byScope: JmcScopeBar[] = kept.map((group) => ({
    key: group.key,
    label: group.label,
    measured: group.measured,
    certified: group.certified,
    count: group.entryIds.size,
  }));
  if (folded.length > 0) {
    const otherIds = new Set<string>();
    let measured = 0;
    let certified = 0;
    for (const group of folded) {
      measured += group.measured;
      certified += group.certified;
      group.entryIds.forEach((id) => otherIds.add(id));
    }
    byScope.push({ key: "other", label: "Other", measured, certified, count: otherIds.size });
  }

  /* ── Stage times ── */

  const stageTimes: JmcStageTime[] = steps.map((step, index) => {
    const samples = stageSamples[index]!;
    const mean = samples.length
      ? samples.reduce((sum, days) => sum + days, 0) / samples.length
      : null;
    return {
      id: String(step.id),
      name: step.name,
      averageDays: mean === null ? null : Math.round(mean * 10) / 10,
      cleared: samples.length,
      waiting: stageWaiting[index]!,
    };
  });

  return {
    liveCount,
    measuredValue,
    certifiedValue,
    certifiedPct: measuredValue > 0 ? Math.round((certifiedValue / measuredValue) * 1000) / 10 : null,
    openCount,
    openValue,
    completedCount,
    completedValue,
    overdueCount,
    unownedCount,
    removedCount: removed.count,
    oldestOpenDays,
    rejectedCount,
    rejectedValue,
    pipeline: removed.count ? [...pipeline.slice(0, -1), removed, ...pipeline.slice(-1)] : pipeline,
    scopeField,
    byScope,
    ageing,
    stageTimes,
  };
}
