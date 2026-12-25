import type { RecurringExpenseSettings, RecurringPaymentMaster } from '../../../lib/recurring-payments';
import type { AccountHead, SubAccountHead } from '../../../lib/types';
// An explicit extension: tested directly under Node.
import { expenseDetailsOf } from '../../../lib/recurring-payments-expense.ts';

/**
 * What the bills of a master would be booked to in Expenses, where each value comes from, and what
 * would stop them being sent. Pure, and worked out by `expenseDetailsOf`, which the server raises the
 * request with, so the masters, the settings page and the real request cannot disagree.
 */

export type BookedMaster = Partial<
  Pick<RecurringPaymentMaster, 'title' | 'category' | 'vendorName' | 'amount' | 'projectId' | 'departmentId' | 'expenseDepartmentId' | 'headOfAccount' | 'subHeadOfAccount'>
>;

export interface ExpenseBooking {
  departmentId: string;
  /** `expense`: the master's own Expense department. `department`: its ordinary department. */
  departmentFrom: 'expense' | 'department' | 'settings' | null;
  projectId: string;
  headOfAccount: string;
  subHeadOfAccount: string;
  headFrom: 'master' | 'category' | 'settings' | null;
  /** What a request needs and nothing gives, in words. The amount is left out: the bill brings it. */
  missing: string[];
}

const filled = (value: unknown) => String(value ?? '').trim() !== '';
export const sameName = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export const categoryHeadsOf = (settings: RecurringExpenseSettings, category: string | undefined) =>
  settings.categoryHeads.find((entry) => sameName(entry.category, category));

export function bookingOf(master: BookedMaster, settings: RecurringExpenseSettings): ExpenseBooking {
  // A payment is raised with its master's own project, department and category.
  const { details, missing } = expenseDetailsOf(
    {
      title: master.title ?? '',
      category: master.category ?? '',
      vendorName: master.vendorName ?? '',
      projectId: master.projectId,
      departmentId: master.departmentId,
      billingPeriodStart: '',
      billingPeriodEnd: '',
      expectedAmount: Number(master.amount) || 0,
      paidAmount: 0,
    },
    master,
    settings,
  );
  return {
    departmentId: details.departmentId,
    departmentFrom: filled(master.expenseDepartmentId) ? 'expense' : filled(master.departmentId) ? 'department' : filled(settings.departmentId) ? 'settings' : null,
    projectId: details.projectId,
    headOfAccount: details.headOfAccount,
    subHeadOfAccount: details.subHeadOfAccount,
    headFrom: filled(master.headOfAccount) ? 'master' : filled(categoryHeadsOf(settings, master.category)?.headOfAccount) ? 'category' : filled(settings.headOfAccount) ? 'settings' : null,
    // No head at all is one thing to put right, not two.
    missing: missing.filter((item) => item !== 'amount' && !(item === 'sub-head of account' && missing.includes('head of account'))),
  };
}

/** `Office › Internet`. */
export const headsInWords = (heads: { headOfAccount: string; subHeadOfAccount: string }) => [heads.headOfAccount, heads.subHeadOfAccount].filter(Boolean).join(' › ');

const either = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);

/** What is known about departments beyond the master itself. Whatever has not loaded is left out and not judged. */
export interface DepartmentFacts {
  /** Names by id; empty until the departments load. */
  names: ReadonlyMap<string, string>;
  /** Whether a department has a serial number in Expenses, by id. */
  hasSeries: ReadonlyMap<string, boolean>;
}

/** Every reason the bills of this master could not be sent to Expenses, each a short phrase. */
export function sendProblems(booking: ExpenseBooking, departments: DepartmentFacts): string[] {
  const problems = booking.missing.length ? [`no ${either(booking.missing)}`] : [];
  const { departmentId } = booking;
  if (departmentId && departments.names.size && !departments.names.has(departmentId)) problems.push('its department is no longer in the list');
  else if (departmentId && departments.hasSeries.get(departmentId) === false) problems.push(`${departments.names.get(departmentId) ?? 'its department'} has no serial number in Expenses`);
  return problems;
}

/** The same as one line for the register and the master's page; null when nothing stops them. */
export function sendIssue(booking: ExpenseBooking, departments: DepartmentFacts): string | null {
  const problems = sendProblems(booking, departments);
  return problems.length ? `Bills cannot be sent to Expenses: ${problems.join('; ')}` : null;
}

/* ── the lists of heads ─────────────────────────────────────────────────────────────────────── */

export interface HeadLists {
  heads: readonly AccountHead[];
  subHeads: readonly SubAccountHead[];
}

export const headNames = ({ heads }: HeadLists) => [...new Set(heads.map((head) => head.name?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** The sub-heads under a head. Requests name both by name, so two heads of one name share theirs. */
export function subHeadNames({ heads, subHeads }: HeadLists, head: string): string[] {
  const ids = new Set(heads.filter((item) => sameName(item.name, head)).map((item) => item.id));
  return [...new Set(subHeads.filter((item) => ids.has(item.headId)).map((item) => item.name?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** A head as chosen: the sub-head stays only if it is under it, and is filled in when there is just one. */
export function chooseHead(lists: HeadLists, head: string, subHead: string): { headOfAccount: string; subHeadOfAccount: string } {
  if (!head) return { headOfAccount: '', subHeadOfAccount: '' };
  const under = subHeadNames(lists, head);
  return { headOfAccount: head, subHeadOfAccount: under.find((name) => sameName(name, subHead)) ?? (under.length === 1 ? under[0] : '') };
}

export interface HeadPair {
  headOfAccount: string;
  subHeadOfAccount: string;
}

/**
 * The pair a file's two cells mean, or why they mean none. A sub-head alone is enough when only one
 * head has it, which is how Expenses' own form fills in the head.
 */
export function readHeads(lists: HeadLists, head: string, subHead: string): HeadPair | { column: 'head' | 'subHead'; problem: string } {
  if (!head && !subHead) return { headOfAccount: '', subHeadOfAccount: '' };
  if (!lists.heads.length) return { column: head ? 'head' : 'subHead', problem: 'The heads of account in Expenses could not be read. Close this, reload the page and try again.' };
  if (!subHead) return { column: 'subHead', problem: 'Is needed when a head of account is given.' };
  if (!head) {
    const owners = headNames(lists).filter((name) => subHeadNames(lists, name).some((item) => sameName(item, subHead)));
    if (owners.length === 1) return { headOfAccount: owners[0], subHeadOfAccount: subHeadNames(lists, owners[0]).find((item) => sameName(item, subHead))! };
    return { column: 'subHead', problem: owners.length ? `“${subHead}” is under more than one head: ${owners.join(', ')}. Fill in the head as well.` : `“${subHead}” is not a sub-head of account in Expenses.` };
  }
  const known = headNames(lists).find((name) => sameName(name, head));
  if (!known) return { column: 'head', problem: `“${head}” is not a head of account in Expenses.` };
  const under = subHeadNames(lists, known).find((name) => sameName(name, subHead));
  return under ? { headOfAccount: known, subHeadOfAccount: under } : { column: 'subHead', problem: `“${subHead}” is not under “${known}” in Expenses.` };
}
