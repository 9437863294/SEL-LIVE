import {
  actionableRecurringCycle,
  buildRecurringCycle,
  buildRecurringCycleSchedule,
  describeRecurrence,
  isOpenObligation,
  outstandingAmountOf,
  pendingRecurringCycles,
  recurringObligationId,
  type PaymentObligation,
  type RecurrenceOptions,
  type RecurrenceRuleInput,
  type RecurringCycle,
  type RecurringPaymentMaster,
} from '@/lib/recurring-payments';
import { addDaysTo, formatDay, monthlyCommitment } from '@/lib/recurring-payments-analytics';
import { personSubtitle, resolveDesignation, type PersonLike } from '@/lib/people-directory';

/**
 * What the masters register, the master page, the form and the renewals report all ask about a
 * master: is it generating, when is it next due, when does it end, and what is missing before it can
 * be switched on. Pure, so two screens cannot answer differently.
 */

const localDate = (value: string) => new Date(`${value}T00:00:00`);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD — rejects 2026-02-30 as well as 01/04/2026. */
export function isValidIsoDate(value: string | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** "3 payments" / "1 payment". */
export const countOf = (count: number, noun: string, plural = `${noun}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? noun : plural}`;

/** `E1597 · A. Sridhar Patro · Site Engineer` — how a person is named in every picker here. */
export function personLine(person: PersonLike): string {
  const name = person.name?.trim() || person.email?.trim() || 'Unnamed user';
  const detail = personSubtitle(person);
  return [resolveDesignation(person).employeeCode, name, detail === name ? '' : detail].filter(Boolean).join(' · ');
}

/** Where a master belongs: its project, else its branch. */
export const masterScope = (master: Pick<RecurringPaymentMaster, 'projectName' | 'branchName'>) => master.projectName || master.branchName || 'Organization-wide';

/**
 * What stops a master from being activated: the same mandatory fields the master form enforces.
 * "Activate" is one click, so without this an imported draft with no owner or start date went
 * straight into automation without ever passing the form's validation.
 */
export function activationBlockers(master: RecurringPaymentMaster): string[] {
  const missing: string[] = [];
  if (!master.title?.trim()) missing.push('title');
  if (!master.category) missing.push('category');
  if (!master.vendorName?.trim()) missing.push('vendor');
  if (!isValidIsoDate(master.startDate)) missing.push('start date');
  if (!master.assignedTo) missing.push('payment owner');
  if (master.amountType === 'Fixed' && !Number(master.amount)) missing.push('fixed amount');
  return missing;
}

/** The schedule in words, one clause per line. `describeRecurrence` joins them with a dot. */
export function scheduleLines(rules: RecurrenceRuleInput): string[] {
  return describeRecurrence(rules)
    .split(' · ')
    .map((line) => line.charAt(0).toUpperCase() + line.slice(1));
}

/* ── a master's standing ────────────────────────────────────────────────────────────────────── */

export interface MasterFacts {
  /**
   * The earliest cycle still missing a payment — for an arrears-billed master the closed period whose
   * bill has arrived, not the period today sits inside. It is what "Generate now" creates.
   */
  nextCycle: RecurringCycle | null;
  /** The next date money is due: an unpaid payment already raised, else the next cycle to be raised. */
  nextDue: string | null;
  /** Cycles whose day to be raised has passed with no payment made for them. */
  missing: RecurringCycle[];
  /** Why an active master is not generating as it should; null when it is, or is not active. */
  issue: string | null;
  outstanding: number;
  openCount: number;
  overdueCount: number;
  lastBill: number | null;
  /** All of the master's payments, not deleted. */
  payments: PaymentObligation[];
}

export interface MasterFactsInput {
  organizationId: string;
  /** Not deleted, status as shown (late ones read Overdue). */
  payments: PaymentObligation[];
  /** Ids of every payment ever raised, deleted ones included: they still occupy their cycle. */
  generatedIds: ReadonlySet<string>;
  today: string;
  isWorkingDay?: RecurrenceOptions['isWorkingDay'];
}

export function masterFacts(master: RecurringPaymentMaster, input: MasterFactsInput): MasterFacts {
  const { organizationId, payments, generatedIds, today, isWorkingDay } = input;
  const asOf = localDate(today);
  const isGenerated = (cycle: RecurringCycle) => generatedIds.has(recurringObligationId(organizationId, master.id, cycle.key));
  const hasStart = isValidIsoDate(master.startDate);
  const active = master.status === 'Active' && !master.deleted;
  const ended = Boolean(master.endDate && master.endDate < today);

  const nextCycle = hasStart ? actionableRecurringCycle(master, asOf, { isWorkingDay, isGenerated }) : null;
  let missing: RecurringCycle[] = [];
  if (active && hasStart) {
    // Raised on the nightly run of its generation date, so a cycle due today is not missing yet.
    missing = pendingRecurringCycles(master, asOf, { isWorkingDay }).filter((cycle) => cycle.generationDate < today && !isGenerated(cycle));
    // The run stops looking once a master has ended, so a last cycle billed after the end date is
    // never raised. Named here, or nobody would know that bill is outstanding.
    if (ended && master.endDate) {
      // The list opens a few cycles before the end date and stops with the agreement, so its last
      // entry is the last cycle there will be.
      const last = buildRecurringCycleSchedule(master, { from: localDate(master.endDate), count: 8, isWorkingDay }).at(-1);
      if (last && !isGenerated(last)) missing = [last];
    }
  }

  const open = payments.filter(isOpenObligation);
  const upcoming = open.map((payment) => payment.dueDate).filter((date) => date && date >= today);
  if (active && nextCycle && nextCycle.dueDate >= today) upcoming.push(nextCycle.dueDate);
  const nextDue = upcoming.sort()[0] ?? (active ? (nextCycle?.dueDate ?? null) : null);

  const names = missing.map((cycle) => cycle.label).join(', ');
  let issue: string | null = null;
  if (active) {
    if (!hasStart) issue = 'No start date';
    else if (ended) issue = `Ended ${formatDay(master.endDate)}, still active${names ? `; no payment for ${names}` : ''}`;
    else if (master.autoGenerationEnabled === false) issue = `Automatic generation is off${names ? `; no payment for ${names}` : ''}`;
    else if (names) issue = `No payment raised for ${names}`;
  }

  const bills = payments.filter((payment) => Number(payment.billAmount) > 0).sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  return {
    nextCycle,
    nextDue,
    missing,
    issue,
    outstanding: open.reduce((sum, payment) => sum + outstandingAmountOf(payment), 0),
    openCount: open.length,
    overdueCount: open.filter((payment) => payment.status === 'Overdue').length,
    lastBill: bills.length ? Number(bills[0].billAmount) : null,
    payments,
  };
}

/* ── ending and renewing ────────────────────────────────────────────────────────────────────── */

export const ENDING_SOON_DAYS = 60;

/** Active, and its end date falls between today and `days` from now. */
export const endsWithin = (master: RecurringPaymentMaster, today: string, days: number) =>
  master.status === 'Active' && Boolean(master.endDate) && master.endDate! >= today && master.endDate! <= addDaysTo(today, days);

export interface AgreementTerm {
  /** The date the agreement ends or falls due for renewal; null when it simply runs on. */
  date: string | null;
  kind: 'Ends' | 'Renews yearly' | 'Runs on';
}

/**
 * When an agreement comes up. Its own end date where it has one. An insurance policy or an AMC is
 * usually kept as `Renewable` or `Yearly` with no end date at all: those come up when the year they
 * are in runs out, and reading them as "no end date" would leave out the very agreements that lapse.
 */
export function agreementTerm(master: RecurringPaymentMaster, today: string): AgreementTerm {
  if (master.endDate) return { date: master.endDate, kind: 'Ends' };
  if ((master.frequency !== 'Renewable' && master.frequency !== 'Yearly') || !isValidIsoDate(master.startDate)) return { date: null, kind: 'Runs on' };
  const from = localDate(master.startDate > today ? master.startDate : today);
  return { date: buildRecurringCycle(master, from)?.billingPeriodEnd ?? null, kind: 'Renews yearly' };
}

export const yearlyCommitment = (master: RecurringPaymentMaster) => monthlyCommitment(master) * 12;
