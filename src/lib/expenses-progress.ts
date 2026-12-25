/**
 * An expense request together with the requisition it became: which requisition that is, the
 * reception number it goes by, the stage a department asks about, and whether it looks like a test
 * entry. One reading for the registers, the dashboard, My requests, the details dialog, the Excel
 * exports and the server's edit, so none of them can disagree.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

import { requisitionProgress, type ProgressRequisition, type ProgressStage } from './requisition-progress.ts';

/** The requisition a request turned into, looked up the way every module links them. */
export function requisitionOf<T>(byRequestNo: Map<string, T>, expense: { requestNo?: string }): T | undefined {
  return byRequestNo.get((expense.requestNo || '').trim());
}

/** A requisition's `date` (a Timestamp, or text on imported rows) as `yyyy-MM-dd` text. */
function calendarDayOf(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const date =
    value instanceof Date
      ? value
      : typeof (value as { toDate?: unknown }).toDate === 'function'
        ? (value as { toDate: () => Date }).toDate()
        : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * The reception number and date a request goes by. Daily Requisition writes them back onto the
 * request when its entry sheet receives it — but a requisition brought in by import does not, so a
 * live requisition's own number stands in for a blank one. A cancelled requisition does not: the
 * request is no longer received.
 */
export function receptionOf(
  expense: { receptionNo?: string; receptionDate?: string },
  requisition?: { receptionNo?: string; status?: string; date?: unknown } | null,
): { receptionNo: string; receptionDate: string } {
  const live = requisition && requisition.status !== 'Cancelled' ? requisition : null;
  const receptionNo = (expense.receptionNo || '').trim() || (live?.receptionNo || '').trim();
  if (!receptionNo) return { receptionNo: '', receptionDate: '' };
  const receptionDate = (expense.receptionDate || '').trim() || (requisition ? calendarDayOf(requisition.date) : '');
  return { receptionNo, receptionDate };
}

/** The registers' stage filter: the workflow's own steps folded into what a department asks about. */
export type StageFilter =
  | 'all'
  | 'not-received'
  | 'in-workflow'
  | 'awaiting-payment'
  | 'part-paid'
  | 'paid'
  | 'cancelled';

export const STAGE_FILTERS: ReadonlyArray<{ value: StageFilter; label: string }> = [
  { value: 'all', label: 'All stages' },
  { value: 'not-received', label: 'Not received' },
  { value: 'in-workflow', label: 'In workflow' },
  { value: 'awaiting-payment', label: 'Awaiting payment' },
  { value: 'part-paid', label: 'Part paid' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** At finance, received, needs review and verified are all "in workflow" to the department. */
export function stageFilterOf(stage: ProgressStage): Exclude<StageFilter, 'all'> {
  switch (stage) {
    case 'not-received':
    case 'awaiting-payment':
    case 'part-paid':
    case 'paid':
    case 'cancelled':
      return stage;
    default:
      return 'in-workflow';
  }
}

export function matchesStageFilter(filter: StageFilter, requisition: ProgressRequisition | undefined): boolean {
  return filter === 'all' || stageFilterOf(requisitionProgress(requisition).stage) === filter;
}

/* ── test entries ──────────────────────────────────────────────────────────── */

const TEST_WORD = /\btest(ing)?\b/i;

/**
 * Why a request looks like one raised to try the system out — a description that is only "test" /
 * "testing", or a project or party with "test" in its name — or null. Only ever a hint: the
 * registers offer to hide such rows and the details dialog says so; nothing is removed.
 */
export function testEntryReason(expense: { description?: string; partyName?: string }, projectName: string): string | null {
  const description = (expense.description || '').trim();
  if (/^test(ing)?$/i.test(description)) return `Description says “${description}”`;
  if (TEST_WORD.test(projectName)) return `The project is “${projectName}”`;
  const party = (expense.partyName || '').trim();
  if (TEST_WORD.test(party)) return `The party is “${party}”`;
  return null;
}
