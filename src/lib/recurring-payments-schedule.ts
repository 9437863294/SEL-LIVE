/**
 * Schedule math for the Recurring Payments module: given a master's recurrence rules, resolves the
 * dates of each billing cycle.
 *
 * Deliberately dependency-free — no Firestore SDK, no React — because the same math has to run in
 * three places that can't share a client: the browser form (live preview of an unsaved master), the
 * client-side "Generate now" actions, and the Admin-SDK cron route. It also keeps the logic
 * directly unit-testable, since `recurring-payments.ts` re-exports a client-SDK-only helper that
 * can't be loaded outside a bundler.
 *
 * Every cycle resolves five dates in a fixed derivation order, which is what makes the schedule
 * explainable to the user configuring it:
 *
 *   billing period → expectedBillDate → dueDate → overdueDate
 *                    generationDate = expectedBillDate − lead time
 *
 * The bill date is the anchor rather than the due date. That ordering is what makes rules like
 * "payment due N days after the bill date" computable at all, and it prevents a due date from ever
 * landing before the bill it settles exists.
 */

export type RecurrenceFrequency = 'Weekly' | 'Monthly' | 'Bi-monthly' | 'Quarterly' | 'Half-yearly' | 'Yearly' | 'Renewable' | 'Custom';

/**
 * When the vendor's bill for a billing period is expected to exist.
 *
 * The rules split by which end of the period the bill hangs off:
 * - **Arrears** — the service happens, then it is billed: `End of billing period`,
 *   `Days after period end`, and `Fixed day of month` (which anchors to the period's *last* month,
 *   so on a multi-month period it lands near the end).
 * - **Advance / prepaid** — billed for a period yet to come: `Start of billing period`, and
 *   `Days before period start` for the common case of an invoice raised a week or so ahead of the
 *   period it covers.
 */
export type BillDateRule = 'End of billing period' | 'Start of billing period' | 'Days before period start' | 'Fixed day of month' | 'Days after period end';

/** When payment is due, always measured from the expected bill date. */
export type DueDateRule = 'Days after bill date' | 'Fixed day of month' | 'Last day of month' | 'Last working day of month' | 'Same as bill date';

/** Rule values saved before the schedule was made computable; normalized on read. */
export type LegacyDueDateRule = 'Days after generation date' | 'Last working day' | 'Custom date logic';

export const BILL_DATE_RULES: BillDateRule[] = ['End of billing period', 'Days after period end', 'Fixed day of month', 'Start of billing period', 'Days before period start'];
export const DUE_DATE_RULES: DueDateRule[] = ['Days after bill date', 'Fixed day of month', 'Last day of month', 'Last working day of month', 'Same as bill date'];

/**
 * The recurrence fields of a master. `RecurringPaymentMaster` extends this, so a master can always
 * be passed straight to any function here and the two can't drift apart.
 */
export interface RecurrenceRuleInput {
  frequency: RecurrenceFrequency;
  startDate: string;
  endDate?: string;
  /** Interval for the `Custom` frequency; ignored otherwise. */
  customIntervalDays?: number | null;
  /**
   * Day of the month a billing period opens on, for the month-based frequencies (Monthly through
   * Yearly). Defaults to 1, i.e. periods aligned to calendar months. Set it to 17 for a vendor who
   * bills the 17th to the 16th, as most postpaid telecom accounts do. Ignored by the Weekly,
   * Custom and Renewable frequencies, which are already anchored to the master's start date.
   */
  periodAnchorDay?: number;
  billDateRule?: BillDateRule;
  /**
   * Day-of-month for the `Fixed day of month` bill rule, or the day offset for
   * `Days after period end` / `Days before period start`.
   */
  billDayOffset?: number;
  dueDateRule?: DueDateRule | LegacyDueDateRule;
  /** Day-of-month for the `Fixed day of month` due rule, or the day offset for `Days after bill date`. */
  dueDay: number;
  /** Days after the due date before the obligation counts as overdue. */
  gracePeriodDays?: number;
  /** Days before the expected bill date that the obligation record is created. */
  generateLeadDays?: number;
  /** @deprecated Fallback for `generateLeadDays` on masters saved while the lead time was anchored to the due date. */
  generateBeforeDueDays?: number;
}

/** One billing cycle of a master, with every date in the derivation chain resolved. */
export interface RecurringCycle {
  key: string;
  label: string;
  /** Cycle number relative to the period containing the master's start date (0-based). */
  index: number;
  billingPeriodStart: string;
  billingPeriodEnd: string;
  /** When the vendor's bill is expected, per the master's `billDateRule`. */
  expectedBillDate: string;
  dueDate: string;
  /** `dueDate` + `gracePeriodDays` — payment is only late after this date. */
  overdueDate: string;
  /** When automation creates the obligation record: `expectedBillDate` − lead time, never before the master starts. */
  generationDate: string;
}

export interface RecurrenceOptions {
  /** Used by the `Last working day of month` due rule. Defaults to Mon–Fri when the org's working calendar isn't loaded. */
  isWorkingDay?: (date: Date) => boolean;
}

/**
 * Maps the free-form rule values that could previously be saved onto the computable set. The old
 * options were never read by any calculation, so nothing depended on their distinctions: "Days
 * after generation date" and "Custom date logic" both collapse to a plain offset from the bill
 * date, and "Last working day" gains the month qualifier it always implied.
 */
export function normalizeDueDateRule(value?: string): DueDateRule {
  if (value === 'Last working day' || value === 'Last working day of month') return 'Last working day of month';
  if (value === 'Fixed day of month') return 'Fixed day of month';
  if (value === 'Last day of month') return 'Last day of month';
  if (value === 'Same as bill date') return 'Same as bill date';
  return 'Days after bill date';
}

const DAY_MS = 86_400_000;
/** "1 day", "3 days". */
const dayCount = (days: number, word = 'day') => `${days} ${word}${days === 1 ? '' : 's'}`;

const padDatePart = (value: number) => String(value).padStart(2, '0');

export function recurringDateOnly(date: Date) {
  return `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`;
}

function localDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function isoWeek(date: Date) {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  utc.setUTCDate(utc.getUTCDate() + 4 - (utc.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return { year: utc.getUTCFullYear(), week: Math.ceil((((utc.getTime() - yearStart.getTime()) / DAY_MS) + 1) / 7) };
}

const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
/** Last calendar day of a month; `month` may be out of range (12 → January of the next year). */
const monthEnd = (year: number, month: number) => new Date(year, month + 1, 0);
/** A day-of-month clamped into the given month, so "the 31st" resolves to Feb 28/29 rather than spilling into March. */
const dayOfMonth = (year: number, month: number, day: number) =>
  new Date(year, month, Math.min(Math.max(1, Math.round(day) || 1), monthEnd(year, month).getDate()));
const defaultIsWorkingDay = (date: Date) => date.getDay() !== 0 && date.getDay() !== 6;

function previousWorkingDay(date: Date, isWorkingDay: (value: Date) => boolean) {
  let cursor = date;
  // A calendar with every day marked non-working would otherwise loop forever; a month is the
  // widest meaningful search, past which the unadjusted date is the honest answer.
  for (let guard = 0; guard < 31 && !isWorkingDay(cursor); guard += 1) cursor = addDays(cursor, -1);
  return cursor;
}

const monthsPerCycle = (frequency: RecurrenceFrequency) =>
  frequency === 'Bi-monthly' ? 2 : frequency === 'Quarterly' ? 3 : frequency === 'Half-yearly' ? 6 : frequency === 'Yearly' ? 12 : 1;

const anchorDayOf = (master: RecurrenceRuleInput) =>
  Math.min(31, Math.max(1, Math.round(Number(master.periodAnchorDay || 1)) || 1));

/**
 * A month index (year * 12 + month) shifted so it names the period a date belongs to rather than
 * the calendar month it sits in. With an anchor of 17, 10 July belongs to the period that opened on
 * 17 June, so it counts as June. With the default anchor of 1 this is just the calendar month,
 * which is what keeps existing cycle keys byte-identical.
 */
function anchoredMonthIndex(date: Date, anchorDay: number) {
  return date.getFullYear() * 12 + date.getMonth() - (date.getDate() < anchorDay ? 1 : 0);
}

/**
 * The nominal (unclamped) bounds of cycle `index`, where index 0 is the cycle containing the
 * master's start date. Period bucketing is deliberately unchanged from the original
 * implementation — the cycle key it produces forms the obligation's Firestore document id, so any
 * shift here would make automation regenerate obligations that already exist under the old key.
 */
function cyclePeriod(master: RecurrenceRuleInput, index: number) {
  const masterStart = localDate(master.startDate);
  if (master.frequency === 'Weekly') {
    const weekday = masterStart.getDay() || 7;
    const nominalStart = addDays(masterStart, -weekday + 1 + index * 7);
    const week = isoWeek(nominalStart);
    return { nominalStart, nominalEnd: addDays(nominalStart, 6), key: `${week.year}-W${padDatePart(week.week)}` };
  }
  if (master.frequency === 'Renewable') {
    const nominalStart = new Date(masterStart.getFullYear() + index, masterStart.getMonth(), masterStart.getDate());
    return {
      nominalStart,
      nominalEnd: new Date(nominalStart.getFullYear() + 1, nominalStart.getMonth(), nominalStart.getDate() - 1),
      key: `R${nominalStart.getFullYear()}-${padDatePart(nominalStart.getMonth() + 1)}-${padDatePart(nominalStart.getDate())}`,
    };
  }
  if (master.frequency === 'Custom') {
    const interval = Math.max(1, Number(master.customIntervalDays || 30));
    const nominalStart = addDays(masterStart, index * interval);
    return {
      nominalStart,
      nominalEnd: addDays(nominalStart, interval - 1),
      key: `C${String(index + 1).padStart(4, '0')}-${recurringDateOnly(nominalStart)}`,
    };
  }
  const months = monthsPerCycle(master.frequency);
  const anchorDay = anchorDayOf(master);
  // The multi-month grid is phased from the master's own first period, not snapped to an absolute
  // month grid (`floor(monthIndex / months) * months`). Snapping put the phase on a boundary that
  // means nothing to the user — every third month counted from year zero — and, worse, could place
  // the master's start date near the *end* of a bucket that began before the master existed. A
  // quarterly master starting 1 Jan with a 17th anchor then produced a first "quarter" of
  // 1–16 Jan: sixteen days, carrying a full quarter's expected amount and a bill date derived from
  // that stub. Phasing from the start date makes the first cycle the period the master actually
  // joined, and every cycle after it a whole one.
  //
  // `months === 1` is unaffected (the snap was already a no-op), so Monthly — along with Weekly,
  // Custom and Renewable, which never used this branch — keeps byte-identical cycle keys. Only
  // Bi-monthly/Quarterly/Half-yearly/Yearly re-phase, and only when the start month wasn't already
  // on the absolute grid.
  const startBucket = anchoredMonthIndex(masterStart, anchorDay);
  const bucket = startBucket + index * months;
  const nominalStart = dayOfMonth(Math.floor(bucket / 12), bucket % 12, anchorDay);
  // The period runs up to the day before the next one opens, so an anchored cycle ends on the 16th
  // when it started on the 17th. With the default anchor of 1 this is the last day of the month.
  const nominalEnd = addDays(dayOfMonth(Math.floor(bucket / 12), (bucket % 12) + months, anchorDay), -1);
  return {
    nominalStart,
    nominalEnd,
    key: `${nominalStart.getFullYear()}-${padDatePart(nominalStart.getMonth() + 1)}${months === 1 ? '' : `-${months}M`}`,
  };
}

/** Index of the cycle containing `date`, counting from the cycle that contains the master's start date. */
function cycleIndexAt(master: RecurrenceRuleInput, date: Date) {
  const masterStart = localDate(master.startDate);
  if (master.frequency === 'Weekly') {
    const startMonday = addDays(masterStart, -(masterStart.getDay() || 7) + 1);
    const monday = addDays(date, -(date.getDay() || 7) + 1);
    return Math.round((monday.getTime() - startMonday.getTime()) / DAY_MS / 7);
  }
  if (master.frequency === 'Renewable') {
    const elapsedMonths = (date.getFullYear() - masterStart.getFullYear()) * 12 + date.getMonth() - masterStart.getMonth();
    const index = Math.floor(elapsedMonths / 12);
    // This year's anniversary hasn't come round yet when the day-of-month is still ahead.
    return date < new Date(masterStart.getFullYear() + index, masterStart.getMonth(), masterStart.getDate()) ? index - 1 : index;
  }
  if (master.frequency === 'Custom') {
    const interval = Math.max(1, Number(master.customIntervalDays || 30));
    return Math.floor(Math.round((date.getTime() - masterStart.getTime()) / DAY_MS) / interval);
  }
  const months = monthsPerCycle(master.frequency);
  const anchorDay = anchorDayOf(master);
  // Counted from the master's own first period, matching the phasing in `cyclePeriod`. `Math.floor`
  // rather than a plain divide so a date before the master starts yields a negative index, which
  // `buildCycleAtIndex` rejects, instead of a fraction.
  const elapsed = anchoredMonthIndex(date, anchorDay) - anchoredMonthIndex(masterStart, anchorDay);
  return Math.floor(elapsed / months);
}

/**
 * When the vendor's bill for this period is expected to exist.
 *
 * Defaults to `Start of billing period` when the master has no rule saved. That's the
 * backwards-compatible default, not the recommended one: combined with the `Fixed day of month`
 * due rule it reproduces exactly what masters created before the schedule became computable
 * already resolved to (`periodStart + dueDay - 1`). New masters default to `End of billing period`
 * in the form, which is what actually matches how utility and service bills arrive.
 */
function resolveExpectedBillDate(master: RecurrenceRuleInput, periodStart: Date, periodEnd: Date) {
  const offset = Number(master.billDayOffset ?? 1);
  switch (master.billDateRule || 'Start of billing period') {
    case 'End of billing period':
      return periodEnd;
    case 'Days after period end':
      return addDays(periodEnd, Math.max(0, Math.round(offset) || 0));
    // Prepaid: the invoice lands before the period it covers, so the bill date — and therefore the
    // due date derived from it — can precede the period start. Nothing downstream assumes the bill
    // falls inside its own period; the due-date rules all measure from the bill date.
    case 'Days before period start':
      return addDays(periodStart, -Math.max(0, Math.round(offset) || 0));
    case 'Fixed day of month': {
      const candidate = dayOfMonth(periodEnd.getFullYear(), periodEnd.getMonth(), offset);
      // A billing day that already passed within this period belongs to the next month.
      return candidate < periodStart ? dayOfMonth(periodEnd.getFullYear(), periodEnd.getMonth() + 1, offset) : candidate;
    }
    default:
      return periodStart;
  }
}

/**
 * When payment is due. Every rule is measured from the expected bill date, never from the period,
 * so a due date can't land before the bill it settles exists — the defect in the original
 * offset-from-period-start calculation, which for a master starting mid-month resolved the first
 * cycle's due date to the end of the partial period instead of the configured day.
 */
function resolveDueDate(master: RecurrenceRuleInput, billDate: Date, isWorkingDay: (value: Date) => boolean) {
  const dueDay = Number(master.dueDay ?? 1);
  switch (normalizeDueDateRule(master.dueDateRule)) {
    case 'Same as bill date':
      return billDate;
    case 'Fixed day of month': {
      const candidate = dayOfMonth(billDate.getFullYear(), billDate.getMonth(), dueDay);
      return candidate < billDate ? dayOfMonth(billDate.getFullYear(), billDate.getMonth() + 1, dueDay) : candidate;
    }
    case 'Last day of month':
      return monthEnd(billDate.getFullYear(), billDate.getMonth());
    case 'Last working day of month': {
      const candidate = previousWorkingDay(monthEnd(billDate.getFullYear(), billDate.getMonth()), isWorkingDay);
      return candidate < billDate
        ? previousWorkingDay(monthEnd(billDate.getFullYear(), billDate.getMonth() + 1), isWorkingDay)
        : candidate;
    }
    default:
      return addDays(billDate, Math.max(0, Math.round(dueDay) || 0));
  }
}

/** Lead time in days, falling back to the pre-rewrite field for masters saved before it was re-anchored to the bill date. */
export function recurrenceLeadDays(master: Pick<RecurrenceRuleInput, 'generateLeadDays' | 'generateBeforeDueDays'>) {
  return Math.min(365, Math.max(0, Number(master.generateLeadDays ?? master.generateBeforeDueDays ?? 7)));
}

/** Resolves cycle `index` against the master's rules, or null when it falls outside the master's start/end dates. */
function buildCycleAtIndex(master: RecurrenceRuleInput, index: number, options: RecurrenceOptions = {}): RecurringCycle | null {
  if (index < 0) return null;
  const masterStart = localDate(master.startDate);
  const masterEnd = master.endDate ? localDate(master.endDate) : null;
  const { nominalStart, nominalEnd, key } = cyclePeriod(master, index);
  const periodStart = nominalStart < masterStart ? masterStart : nominalStart;
  const periodEnd = masterEnd && nominalEnd > masterEnd ? masterEnd : nominalEnd;
  if (periodStart > periodEnd) return null;

  const isWorkingDay = options.isWorkingDay || defaultIsWorkingDay;
  const expectedBillDate = resolveExpectedBillDate(master, periodStart, periodEnd);
  const dueDate = resolveDueDate(master, expectedBillDate, isWorkingDay);
  const overdueDate = addDays(dueDate, Math.max(0, Math.round(Number(master.gracePeriodDays || 0))));
  const generationDate = addDays(expectedBillDate, -recurrenceLeadDays(master));

  return {
    key,
    index,
    label: master.frequency === 'Weekly'
      ? `Week ${isoWeek(nominalStart).week}, ${isoWeek(nominalStart).year}`
      // A period anchored mid-month spans two calendar months, so naming it after one of them
      // would misdescribe it — show the range instead, as Custom/Renewable cycles already do.
      : ['Custom', 'Renewable'].includes(master.frequency) || anchorDayOf(master) > 1
        ? `${recurringDateOnly(periodStart)} to ${recurringDateOnly(periodEnd)}`
        : nominalStart.toLocaleString('en-IN', { month: 'short', year: 'numeric' }),
    billingPeriodStart: recurringDateOnly(periodStart),
    billingPeriodEnd: recurringDateOnly(periodEnd),
    expectedBillDate: recurringDateOnly(expectedBillDate),
    dueDate: recurringDateOnly(dueDate),
    overdueDate: recurringDateOnly(overdueDate),
    // Never before the master itself starts, however long the lead time.
    generationDate: recurringDateOnly(generationDate < masterStart ? masterStart : generationDate),
  };
}

/**
 * Returns the billing cycle containing `asOf`. The cycle key is stable, so both
 * browser and cron generation can safely use organization + master + cycle.
 */
export function buildRecurringCycle(master: RecurrenceRuleInput, asOf = new Date(), options: RecurrenceOptions = {}): RecurringCycle | null {
  const today = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
  if (today < localDate(master.startDate)) return null;
  if (master.endDate && today > localDate(master.endDate)) return null;
  return buildCycleAtIndex(master, cycleIndexAt(master, today), options);
}

/**
 * The next `count` cycles from `from` (or from the master's start date, whichever is later), for
 * previewing a schedule before it's saved. Stops early at the master's end date.
 *
 * Starts at the earliest cycle still awaiting generation rather than strictly at the cycle
 * containing `from`. Under arrears billing those differ (see `pendingRecurringCycles`), and a
 * preview that opened at the current period would hide the very obligation automation is about to
 * create — the closed period whose bill has just arrived and is already due.
 */
export function buildRecurringCycleSchedule(
  master: RecurrenceRuleInput,
  options: RecurrenceOptions & { from?: Date; count?: number } = {},
): RecurringCycle[] {
  const { from = new Date(), count = 3 } = options;
  const masterStart = localDate(master.startDate);
  if (Number.isNaN(masterStart.getTime())) return [];
  const anchor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const pending = pendingRecurringCycles(master, anchor, options);
  const firstIndex = pending.length
    ? pending[0].index
    : Math.max(0, cycleIndexAt(master, anchor < masterStart ? masterStart : anchor));
  const cycles: RecurringCycle[] = [];
  for (let offset = 0; cycles.length < count && offset < count + 12; offset += 1) {
    const cycle = buildCycleAtIndex(master, firstIndex + offset, options);
    if (!cycle) break;
    cycles.push(cycle);
  }
  return cycles;
}

/** How long after its generation date a closing bill is still raised (see `closingCycles`). */
const CLOSING_BILL_DAYS = 60;

/**
 * The last bills of an agreement that has ended: cycles inside its dates whose generation date only
 * arrives after the end date. A connection given up on 31 January and billed five days after each
 * month is generated in February, when the master is already past its end — so its closing bill was
 * never raised, by automation or by hand.
 *
 * Only cycles that could not have been raised while the master ran, and only for a while: a master
 * that ended long ago and was left Active must not start producing old bills.
 */
function closingCycles(master: RecurrenceRuleInput, today: Date, options: RecurrenceOptions): RecurringCycle[] {
  if (!master.endDate) return [];
  const end = localDate(master.endDate);
  if (today <= end || end < localDate(master.startDate)) return [];
  const last = cycleIndexAt(master, end);
  const cycles: RecurringCycle[] = [];
  for (let index = Math.max(0, last - 3); index <= last; index += 1) {
    const cycle = buildCycleAtIndex(master, index, options);
    if (!cycle) continue;
    const generated = localDate(cycle.generationDate);
    if (generated > end && generated <= today && today <= addDays(generated, CLOSING_BILL_DAYS)) cycles.push(cycle);
  }
  return cycles;
}

/**
 * Cycles whose generation date has already arrived and whose obligation should therefore exist by
 * now. Empty when nothing is due yet, so a caller must not treat an empty result as "outside the
 * master's date range"; use `buildRecurringCycle` to tell those two cases apart.
 *
 * This deliberately searches *backwards* as well as forwards, because the cycle that needs an
 * obligation today is often not the cycle today falls inside. Under arrears billing the bill
 * arrives after the period it covers, so a cycle's generation date lands in the *following* period:
 * a 17th-to-16th telecom account billed on the 18th has its 17 Jul – 16 Aug bill generated on
 * 17 Aug, by which point today is already inside the 17 Aug – 16 Sep cycle. Looking only forward
 * from the current cycle skipped that obligation permanently — the bill would arrive, be due, and
 * go overdue without the system ever creating a record for it.
 *
 * `lookbehind` is bounded rather than open-ended so that activating a master with an old start date
 * backfills only the last few cycles instead of its entire history. That bound is the reason a
 * long automation outage can still drop cycles beyond it — deliberate, since silently generating a
 * year of untracked obligations is worse than the gap.
 *
 * The lookahead covers the opposite case: a long lead time puts the next cycle's obligation due for
 * creation while today still sits inside the current one. Callers skip the ones already written.
 */
export function pendingRecurringCycles(
  master: RecurrenceRuleInput,
  asOf = new Date(),
  options: RecurrenceOptions & { lookahead?: number; lookbehind?: number } = {},
): RecurringCycle[] {
  const today = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
  const current = buildRecurringCycle(master, today, options);
  if (!current) return closingCycles(master, today, options);
  const lookahead = Math.max(0, options.lookahead ?? 2);
  const lookbehind = Math.max(0, options.lookbehind ?? 3);
  const cycles: RecurringCycle[] = [];
  for (let index = Math.max(0, current.index - lookbehind); index <= current.index + lookahead; index += 1) {
    const cycle = index === current.index ? current : buildCycleAtIndex(master, index, options);
    if (!cycle) {
      // Only the end-date clamp yields a null, which can't happen for a cycle before the current
      // one — so this always means the master has run out of future cycles.
      if (index > current.index) break;
      continue;
    }
    // Generation dates advance with the cycle index, so the first one still ahead of its window
    // ends the search — no later cycle can qualify either.
    if (localDate(cycle.generationDate) > today) break;
    cycles.push(cycle);
  }
  return cycles;
}

/**
 * The cycle a manual "generate now" should create, and the one worth showing as a master's current
 * position: the earliest cycle still awaiting an obligation, falling back to the cycle today sits
 * inside when nothing is due yet.
 *
 * Manual generation must not use `buildRecurringCycle` directly. Under arrears billing the cycle
 * containing today is *not* the one that needs generating — its bill hasn't been raised yet — so
 * generating it produces an obligation for a period the vendor hasn't billed while the closed
 * period whose bill is already due stays missing. Automation resolves that through
 * `pendingRecurringCycles`; routing every manual path through here keeps the two in agreement.
 *
 * Pass `isGenerated` wherever the caller knows which obligations already exist — which is every
 * caller that writes or displays a "next" cycle. Without it the answer is simply the *oldest*
 * pending cycle, and the pending window reaches three cycles back: a master running since January
 * answered July on 3 October, long after the cron had generated July. "Generate now" then refused
 * with "already exists" while September stayed missing, and the register's Next Due column showed
 * a due date two months stale. With it, the answer is the earliest cycle still missing an
 * obligation, or — once every due cycle exists — the next cycle that does not, so "Generate now"
 * creates the upcoming obligation early rather than offering nothing.
 */
export function actionableRecurringCycle(
  master: RecurrenceRuleInput,
  asOf = new Date(),
  options: RecurrenceOptions & { isGenerated?: (cycle: RecurringCycle) => boolean } = {},
): RecurringCycle | null {
  const pending = pendingRecurringCycles(master, asOf, options);
  const current = buildRecurringCycle(master, asOf, options);
  const { isGenerated } = options;
  if (!isGenerated) return pending[0] || current;
  const missing = pending.find((cycle) => !isGenerated(cycle));
  if (missing) return missing;
  // Outside the master's date range there is nothing to offer, generated or not.
  if (!current) return null;
  const firstIndex = pending.length ? pending[pending.length - 1].index + 1 : current.index;
  // Bounded: a master generated far ahead by hand still terminates, past which "nothing to
  // generate" is the honest answer.
  for (let index = firstIndex; index < firstIndex + 24; index += 1) {
    const cycle = buildCycleAtIndex(master, index, options);
    if (!cycle) return null;
    if (!isGenerated(cycle)) return cycle;
  }
  return null;
}

/** One-line plain-English summary of a master's schedule rules, shown wherever the schedule is configured or reviewed. */
export function describeRecurrence(master: RecurrenceRuleInput): string {
  const billRule = master.billDateRule || 'Start of billing period';
  const billOffset = Math.max(0, Math.round(Number(master.billDayOffset ?? 1)));
  const bill = billRule === 'End of billing period' ? 'bill expected on the last day of each period'
    : billRule === 'Start of billing period' ? 'bill expected on the first day of each period'
      : billRule === 'Days after period end' ? `bill expected ${dayCount(billOffset)} after each period ends`
        : billRule === 'Days before period start' ? `bill expected ${dayCount(billOffset)} before each period starts (paid in advance)`
          : `bill expected on day ${billOffset} of the month`;
  const dueDay = Math.max(0, Math.round(Number(master.dueDay ?? 1)));
  const dueRule = normalizeDueDateRule(master.dueDateRule);
  const due = dueRule === 'Days after bill date' ? `payment due ${dayCount(dueDay)} after the bill date`
    : dueRule === 'Fixed day of month' ? `payment due on day ${dueDay} of the month`
      : dueRule === 'Last day of month' ? 'payment due on the last day of the month'
        : dueRule === 'Last working day of month' ? 'payment due on the last working day of the month'
          : 'payment due on the bill date itself';
  const grace = Math.max(0, Math.round(Number(master.gracePeriodDays || 0)));
  const anchorDay = anchorDayOf(master);
  return [
    `${master.frequency}${master.frequency === 'Custom' ? ` (every ${Math.max(1, Number(master.customIntervalDays || 30))} days)` : ''}`,
    ...(anchorDay > 1 ? [`period runs day ${anchorDay} to day ${anchorDay - 1} of the next month`] : []),
    bill,
    due,
    grace ? `overdue after ${dayCount(grace, 'grace day')}` : 'overdue the day after it falls due',
    `payment created ${dayCount(recurrenceLeadDays(master))} before the bill date`,
  ].join(' · ');
}

/* ------------------------------------------------------------------------------------------------
 * The daily automation schedule
 * ---------------------------------------------------------------------------------------------- */

/**
 * When an organization's automatic run ("Generate all", then workflow activation and reminders)
 * happens. Held as data, not as a cron expression: the scheduler ticks the route every few minutes
 * and the route asks `automationRunDue` whether this organization is due, so an administrator can
 * change the time or the days without a redeploy.
 */
export interface AutomationSchedule {
  enabled: boolean;
  /** Local time of day, `HH:MM` (24-hour), in `timezone`. */
  runTime: string;
  /** Days of the week the run happens on, 0 = Sunday … 6 = Saturday. */
  runDays: number[];
  timezone: string;
}

export const DEFAULT_AUTOMATION_RUN_TIME = '06:00';
export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Minutes after midnight for an `HH:MM` value, or null when it isn't one. */
export function parseRunTime(value: string | undefined): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The calendar date, weekday and minute-of-day at `now` in `timeZone` (server-local if the zone is unknown). */
export function zonedClock(now: Date, timeZone: string): { date: string; weekday: number; minutes: number } {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
      }).formatToParts(now).map((part) => [part.type, part.value]),
    );
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
      minutes: Number(parts.hour) * 60 + Number(parts.minute),
    };
  } catch {
    return { date: recurringDateOnly(now), weekday: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
  }
}

/**
 * Whether the organization's run is due at `now`: switched on, today is a run day, the run time
 * has passed, and today's run hasn't happened. "Has passed" rather than "is now" — a scheduler tick
 * that arrives late, or one skipped altogether, still runs that day on the next tick.
 */
export function automationRunDue(
  schedule: AutomationSchedule,
  now: Date,
  lastRunDate?: string,
): { due: boolean; reason: string; localDate: string } {
  const clock = zonedClock(now, schedule.timezone);
  const at = parseRunTime(schedule.runTime) ?? parseRunTime(DEFAULT_AUTOMATION_RUN_TIME)!;
  const result = (due: boolean, reason: string) => ({ due, reason, localDate: clock.date });
  if (!schedule.enabled) return result(false, 'Automatic runs are switched off');
  if (!(schedule.runDays || []).includes(clock.weekday)) return result(false, `No run on ${WEEKDAY_NAMES[clock.weekday]}`);
  if (clock.minutes < at) return result(false, `Runs at ${schedule.runTime}`);
  if (lastRunDate === clock.date) return result(false, 'Already ran today');
  return result(true, 'Due');
}

/**
 * The next run after `now` as a local date and time, for showing on the settings screen. `ranToday`
 * says whether today's run has already happened; null when the schedule can never run.
 */
export function nextAutomationRun(schedule: AutomationSchedule, now: Date, ranToday: boolean): { date: string; weekday: string; time: string } | null {
  if (!schedule.enabled || !(schedule.runDays || []).length) return null;
  const at = parseRunTime(schedule.runTime) ?? parseRunTime(DEFAULT_AUTOMATION_RUN_TIME)!;
  const clock = zonedClock(now, schedule.timezone);
  const time = `${padDatePart(Math.floor(at / 60))}:${padDatePart(at % 60)}`;
  for (let offset = 0; offset < 8; offset += 1) {
    const weekday = (clock.weekday + offset) % 7;
    if (!schedule.runDays.includes(weekday)) continue;
    // Today still counts when the run hasn't happened — it goes on the next tick if its time passed.
    if (offset === 0 && ranToday) continue;
    return { date: recurringDateOnly(addDays(localDate(clock.date), offset)), weekday: WEEKDAY_NAMES[weekday], time };
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Billing-period adjustment at bill collection
 * ---------------------------------------------------------------------------------------------- */

/** Default for `controls.billingPeriodAdjustmentDays`: how far either end of a period may move. */
export const DEFAULT_BILLING_PERIOD_ADJUSTMENT_DAYS = 5;

/** A billing period as two `YYYY-MM-DD` dates. */
export interface BillingPeriod {
  start: string;
  end: string;
}

const isRealDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
};

/**
 * The window each end of a billing period may be moved within when the bill is collected: `days`
 * either side of the period the obligation was *generated* with.
 *
 * Measured from the generated period, never from the current one — otherwise a bill returned for
 * correction could be nudged another five days on every pass and drift arbitrarily far from the
 * cycle it belongs to.
 */
export function billingPeriodAdjustmentWindow(generated: BillingPeriod, days: number) {
  const span = Math.max(0, Math.round(Number(days) || 0));
  const shift = (value: string, by: number) => recurringDateOnly(addDays(localDate(value), by));
  return {
    days: span,
    startMin: shift(generated.start, -span),
    startMax: shift(generated.start, span),
    endMin: shift(generated.end, -span),
    endMax: shift(generated.end, span),
  };
}

/**
 * Why a proposed billing period is not acceptable, or null when it is. Shared by the Submit Bill
 * form and its transaction, so the browser's check and the one that guards the write cannot drift.
 */
export function billingPeriodAdjustmentError(generated: BillingPeriod, proposed: BillingPeriod, days: number): string | null {
  if (!isRealDate(proposed.start) || !isRealDate(proposed.end)) return 'Enter both billing period dates.';
  if (proposed.start > proposed.end) return 'The billing period cannot end before it starts.';
  const window = billingPeriodAdjustmentWindow(generated, days);
  if (proposed.start < window.startMin || proposed.start > window.startMax)
    return window.days
      ? `The period start can only move ${dayCount(window.days)} either way — between ${window.startMin} and ${window.startMax}.`
      : 'The billing period cannot be changed.';
  if (proposed.end < window.endMin || proposed.end > window.endMax)
    return window.days
      ? `The period end can only move ${dayCount(window.days)} either way — between ${window.endMin} and ${window.endMax}.`
      : 'The billing period cannot be changed.';
  return null;
}

/** The two dates an obligation's timing is read from; a structural subset of `PaymentObligation`. */
export interface ObligationTimingDates {
  dueDate: string;
  /** `dueDate` + the master's grace period. Absent on manual payments and pre-grace obligations. */
  overdueDate?: string;
}

/**
 * Whole days from `asOf` (default: today) to `date`; negative once the date has passed.
 * Local-midnight on both sides, so it never drifts with the time of day it is called at.
 */
export function daysUntilDate(date: string, asOf: Date = new Date()): number {
  const today = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
  return Math.round((localDate(date).getTime() - today.getTime()) / DAY_MS);
}

/**
 * How an obligation's timing reads to a user: days to its due date and — separately — whether it is
 * actually late.
 *
 * Lateness is measured from `overdueDate` (due date + the master's grace period), so it agrees with
 * `effectiveStatus`, which is the module's single definition of Overdue. The workflow-stage queue,
 * the payment register and the payment detail header each carried their own copy of this arithmetic
 * measured from `dueDate` alone, so a payment inside its grace period was labelled "2 day(s)
 * overdue", in red, on a row whose own status column still showed it in good standing — and the
 * reminder sent for that same payment said the opposite ("inside its grace period until …").
 *
 * The three states returned here are the three that reminder already distinguishes: due, late but
 * covered by grace, and genuinely overdue.
 */
export function paymentTiming(payment: ObligationTimingDates, asOf: Date = new Date()): {
  daysUntilDue: number;
  daysPastGrace: number;
  isOverdue: boolean;
  /** True when the due date has passed but the master's grace period has not run out. */
  withinGrace: boolean;
  label: string;
} {
  const daysUntilDue = daysUntilDate(payment.dueDate, asOf);
  const daysPastGrace = -daysUntilDate(payment.overdueDate || payment.dueDate, asOf);
  const isOverdue = daysPastGrace > 0;
  const withinGrace = daysUntilDue < 0 && !isOverdue;
  return {
    daysUntilDue,
    daysPastGrace,
    isOverdue,
    withinGrace,
    label: isOverdue
      ? `${dayCount(daysPastGrace)} overdue`
      : withinGrace
        ? `${dayCount(Math.abs(daysUntilDue))} past due — in grace`
        : daysUntilDue === 0
          ? 'Due today'
          : `Due in ${dayCount(daysUntilDue)}`,
  };
}
