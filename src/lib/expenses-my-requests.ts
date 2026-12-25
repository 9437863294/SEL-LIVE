/**
 * My requests (/expenses/my-requests): the person's own requests, and the one a notice points at.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

import { EMPTY_BANK_VALUE, bankValueOf, type ExpenseBankValue } from './expenses-bank.ts';
import type { StageFilter } from './expenses-progress.ts';
import { statutoryInputFrom, type StatutoryInput } from './statutory.ts';
import type { ExpenseRequest } from './types';

export const MY_REQUESTS_PATH = '/expenses/my-requests';

/** Starts a new request with this one's details on the form. */
export const copyRequestHref = (requestId: string) => `/expenses/new-request?copy=${encodeURIComponent(requestId)}`;

const numberKey = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** The number in `?q=`, or '' when the page was not opened on one request. */
export const requestedNo = (q: string | null | undefined): string => (q ?? '').replace(/\s+/g, ' ').trim();

/**
 * The requests with exactly this number, whatever their date. Not a search: SEL/EXP/1 must not
 * answer with SEL/EXP/10, and an empty answer means the request is not one of this person's.
 */
export function requestsNumbered<T extends { requestNo?: string }>(requests: readonly T[], no: string): T[] {
  const key = numberKey(no);
  return key ? requests.filter(request => numberKey(request.requestNo) === key) : [];
}

/* ── copying a request ───────────────────────────────────────────────────── */

export interface RequestCopy {
  values: {
    departmentId: string;
    projectId: string;
    amount: number;
    headOfAccount: string;
    subHeadOfAccount: string;
    partyName: string;
    description: string;
    remarks: string;
  };
  statutory: StatutoryInput & { gstRegistrationId: string };
  bank: ExpenseBankValue;
}

/**
 * What New Request opens with when an earlier request is copied: what it was for, not the bill that
 * proved it. The invoice number and date are left off, since a second request on the same invoice is
 * the mistake the duplicate-bill check exists for. An account typed by hand comes along with its
 * party; an employee's does not, so it is looked up afresh and a changed account is not paid by
 * habit. A project, department or sub-head no longer on the lists is left to be chosen again.
 */
export function copyOfRequest(
  source: ExpenseRequest,
  lists: {
    departmentIds: readonly string[];
    projectIds: readonly string[];
    subHeads: readonly { name: string; head: string }[];
  },
): RequestCopy {
  const words = (value: unknown) => String(value ?? '').trim().toUpperCase();
  const known = (ids: readonly string[], id: string) => (ids.includes(id) ? id : '');
  const partyName = words(source.partyName);
  const subHead = lists.subHeads.find(entry => entry.name === source.subHeadOfAccount);
  const amount = Number(source.amount);
  return {
    values: {
      departmentId: known(lists.departmentIds, source.departmentId),
      projectId: known(lists.projectIds, source.projectId),
      amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
      headOfAccount: subHead?.head ?? '',
      subHeadOfAccount: subHead?.name ?? '',
      partyName,
      description: words(source.description),
      remarks: words(source.remarks),
    },
    statutory: {
      ...statutoryInputFrom(source.statutory),
      invoiceNo: '',
      invoiceDate: '',
      // Typed for that bill; this one's is worked out from the rate.
      tdsOverride: null,
      gstRegistrationId: source.gstRegistrationId ?? '',
    },
    bank: source.bankDetails?.source === 'manual' ? bankValueOf(source.bankDetails, partyName) : EMPTY_BANK_VALUE,
  };
}

/* ── the list ────────────────────────────────────────────────────────────── */

export interface MyRequestFilters {
  search: string;
  stage: StageFilter;
}

/** The list's own search and Stage filter. Every word typed must be found somewhere on the request. */
export function filterMyRequests<
  T extends { expense: { requestNo?: string; partyName?: string; description?: string }; project: string; stageGroup: string },
>(rows: readonly T[], filters: MyRequestFilters): T[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (filters.stage !== 'all' && row.stageGroup !== filters.stage) return false;
    if (!words.length) return true;
    const text = [row.expense.requestNo, row.expense.partyName, row.expense.description, row.project].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}
