/**
 * What an approval desk says about a record waiting on it: when it is due, how late it is, and the
 * moment something happened. Shared by the JMC, MVAC and Survey stage pages, so "Overdue by 2 days"
 * is worked out one way in all three.
 *
 * Pure — no Firebase, no React.
 */

/**
 * A stored date as a `Date`, or null when there is none or it cannot be read.
 *
 * The registers hold all of these: a Firestore Timestamp, the `{ seconds }` one becomes once it has
 * been through JSON, a Date, milliseconds, and a plain `YYYY-MM-DD` — which is a calendar day, so it
 * is read at local midnight rather than UTC's, or it shows as the day before.
 */
export function readDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  let date: Date | null = null;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "number") {
    date = new Date(value);
  } else if (typeof value === "string") {
    date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  } else if (typeof value === "object") {
    const stamp = value as { toDate?: () => Date; seconds?: unknown; _seconds?: unknown };
    if (typeof stamp.toDate === "function") {
      try {
        date = stamp.toDate();
      } catch {
        return null;
      }
    } else {
      const seconds = typeof stamp.seconds === "number" ? stamp.seconds : stamp._seconds;
      if (typeof seconds === "number") date = new Date(seconds * 1000);
    }
  }
  return date && Number.isFinite(date.getTime()) ? date : null;
}

/** "24 Dec 2026", or "—" when there is no date. */
export function formatDay(value: unknown): string {
  const date = readDate(value);
  return date
    ? date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";
}

/** "24 Dec 2026, 5:30 pm", or "—" when there is no date. */
export function formatMoment(value: unknown): string {
  const date = readDate(value);
  return date
    ? date.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A day for a spreadsheet's date column. The workbook writes a Date by its UTC clock, so local
 * midnight in India would arrive as the day before; this one carries the local day there whole.
 */
export function excelDay(value: unknown): Date | null {
  const date = readDate(value);
  return date ? new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) : null;
}

/** The same for a column that shows the time as well. */
export function excelMoment(value: unknown): Date | null {
  const date = readDate(value);
  return date ? new Date(date.getTime() - date.getTimezoneOffset() * MINUTE) : null;
}

/** "35 minutes", "5 hours", "3 days" — one unit, because a desk is read at a glance. */
export function formatSpan(milliseconds: number): string {
  const span = Math.abs(milliseconds);
  const [amount, unit] =
    span < HOUR
      ? [Math.max(1, Math.round(span / MINUTE)), "minute"]
      : span < 2 * DAY
        ? [Math.round(span / HOUR), "hour"]
        : [Math.floor(span / DAY), "day"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

export type DueState = "none" | "overdue" | "today" | "later";

export interface DueReading {
  date: Date | null;
  state: DueState;
  /** "Overdue by 2 days", "Due in 3 hours", "No time limit". */
  text: string;
  /** The same for a column already headed "Due": "2 days late", "In 3 hours", "No limit". */
  short: string;
}

/** How a deadline stands at `now`. */
export function readDue(deadline: unknown, now: Date): DueReading {
  const date = readDate(deadline);
  if (!date) return { date: null, state: "none", text: "No time limit", short: "No limit" };
  const left = date.getTime() - now.getTime();
  const span = formatSpan(left);
  if (left <= 0) return { date, state: "overdue", text: `Overdue by ${span}`, short: `${span} late` };
  const sameDay = date.toDateString() === now.toDateString();
  return { date, state: sameDay ? "today" : "later", text: `Due in ${span}`, short: `In ${span}` };
}

/**
 * Most urgent first: overdue and due soon by their date, then the ones with no time limit, oldest
 * first. `raised` breaks a tie, so the order never jumps between refreshes.
 */
export function compareByDue(
  a: { due: Date | null; raised: Date | null; id: string },
  b: { due: Date | null; raised: Date | null; id: string },
): number {
  const due = (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity);
  if (due && !Number.isNaN(due)) return due;
  const raised = (a.raised?.getTime() ?? 0) - (b.raised?.getTime() ?? 0);
  return raised || a.id.localeCompare(b.id);
}

/* ---------------- a stage and what is done there ---------------- */

/** One action a stage is configured with. */
export interface StageAction {
  name: string;
  /** The administrator asked for a comment with it. */
  requiresComment: boolean;
}

/** A stage's actions as configured, each once; limited to `known` where a module has a fixed list. */
export function readStageActions(
  step: { actions?: unknown } | null | undefined,
  known?: readonly string[],
): StageAction[] {
  const actions: StageAction[] = [];
  for (const entry of Array.isArray(step?.actions) ? step.actions : []) {
    const name = String((typeof entry === "string" ? entry : (entry as { name?: unknown } | null)?.name) ?? "").trim();
    if (!name || (known && !known.includes(name)) || actions.some((action) => action.name === name)) continue;
    actions.push({
      name,
      requiresComment: typeof entry === "object" && (entry as { requiresComment?: unknown }).requiresComment === true,
    });
  }
  return actions;
}

const PAST: Record<string, string> = {
  Approve: "approved",
  Complete: "completed",
  Verify: "verified",
  Verified: "verified",
  Reject: "rejected",
  "Needs Correction": "marked for correction",
  "Needs Review": "marked for review",
};

/** What has just been done, for a message: "JMC 12 approved". */
export function actionPast(action: string): string {
  return PAST[action] ?? `updated: ${action}`;
}

/** What a person last did to a record at a stage, read off its history; null when nothing. */
export function ownLastAction(
  history: unknown,
  stageName: string,
  userId: string,
): { action: string; at: Date | null } | null {
  let latest: { action: string; at: Date | null } | null = null;
  for (const entry of Array.isArray(history) ? history : []) {
    const log = (entry ?? {}) as { stepName?: unknown; userId?: unknown; action?: unknown; timestamp?: unknown };
    if (!userId || String(log.userId ?? "") !== userId || String(log.stepName ?? "") !== stageName) continue;
    const at = readDate(log.timestamp);
    if (!latest || (at?.getTime() ?? 0) >= (latest.at?.getTime() ?? 0)) {
      latest = { action: String(log.action ?? ""), at };
    }
  }
  return latest;
}

/** The people a record waits for, by name, and how many of them the directory does not hold. */
export function waitingNames(
  ids: readonly unknown[] | null | undefined,
  people: ReadonlyArray<{ id: string; name?: string; email?: string }>,
): { names: string[]; unknown: number } {
  const names: string[] = [];
  let unknown = 0;
  for (const id of new Set((ids ?? []).map(String))) {
    const person = people.find((entry) => entry.id === id);
    if (person?.name || person?.email) names.push(String(person.name || person.email));
    else unknown += 1;
  }
  return { names, unknown };
}

/**
 * Whether `value` falls on or between two `YYYY-MM-DD` days; an empty end is open. Two days given
 * the wrong way round mean the same range, not an empty list.
 */
export function isWithinDays(value: unknown, start: string, end: string): boolean {
  if (!start && !end) return true;
  const [from, to] = start && end && start > end ? [end, start] : [start, end];
  const date = readDate(value);
  if (!date) return false;
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
  return (!from || day >= from) && (!to || day <= to);
}

/**
 * A query's answer, refused when it did not come from the server. Offline, Firestore answers a query
 * with an empty list instead of an error, which a register would show as "nothing recorded yet".
 */
export function fromServer<T extends { metadata: { fromCache: boolean } }>(snapshot: T): T {
  if (snapshot.metadata.fromCache) {
    throw new Error("The server could not be reached. Check your connection and try again.");
  }
  return snapshot;
}

/** The path above a screen's title: the project, once its name is known, then the module. */
export function moduleTrail(
  mappingId: string,
  projectName: string,
  module: { label: string; href: string },
): Array<{ label: string; href: string }> {
  return [
    ...(mappingId && projectName
      ? [{ label: projectName, href: `/project-management?project=${encodeURIComponent(mappingId)}` }]
      : []),
    module,
  ];
}

/**
 * What went wrong, in words for the person on the page. The messages this app throws itself are
 * written for people and pass through; anything from the database or the network carries a code, and
 * is replaced by what to do about it.
 */
export function readableFailure(error: unknown, fallback: string): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const message = error instanceof Error ? error.message : "";
  if (code.endsWith("permission-denied")) {
    return "You do not have the right to do this. Ask an administrator.";
  }
  if (
    code.endsWith("unavailable") ||
    code.endsWith("deadline-exceeded") ||
    /failed to fetch|network|offline|load failed/i.test(message)
  ) {
    return "The connection dropped. Check your signal and try again.";
  }
  // A code means the text was written for a developer; so does a very long or bracketed one.
  if (code || !message || message.length > 200 || /firebase|firestore|undefined|\bnull\b|[{}[\]<>]/i.test(message)) {
    return fallback;
  }
  return message;
}
