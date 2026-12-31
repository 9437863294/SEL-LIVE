/**
 * What to look at first on a project: one line each, the urgent ones first, from the sections that
 * have arrived. A section still loading, failed or closed to this person says nothing here.
 *
 * Pure, so every line is tested.
 */

import { formatINRCompact } from '../bill-tracking/money.ts';
import { SOON_DAYS, shown, type DashboardSections, type NextDate, type Part } from './figures.ts';

export interface AttentionLine {
  key: string;
  tone: 'danger' | 'warning';
  title: string;
  detail: string;
  href?: string;
}

const many = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString('en-IN')} ${count === 1 ? one : more}`;

const DAY = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** '2027-01-12' as "12 Jan 2027". */
export const dayText = (date: string | null | undefined): string => {
  const at = date ? new Date(`${date}T00:00:00Z`) : null;
  return at && !Number.isNaN(at.getTime()) ? DAY.format(at) : '';
};

const upNext = (next: NextDate | null): string => (next ? `Next: ${[next.what, dayText(next.date)].filter(Boolean).join(', ')}.` : '');

/** A Project Management page of this project; an empty path is the module's own. */
export const pmLink = (mappingId: string | null | undefined, path: string): string | undefined => (mappingId ? `/project-management${path ? `/${path}` : ''}?project=${encodeURIComponent(mappingId)}` : undefined);

/** Points behind the projections before it is worth saying. */
const BEHIND_POINTS = 5;
const SCOPE_NAME = { supply: 'Supply', civil: 'Civil', erection: 'Erection' } as const;

/** Bill Tracking's pages this person may open: its dashboard's right alone gives neither. */
export interface BillPages {
  bills: boolean;
  retention: boolean;
}

export function attentionLines(sections: Partial<DashboardSections>, opens: BillPages = { bills: true, retention: true }): AttentionLine[] {
  const lines: AttentionLine[] = [];
  const add = (when: boolean, key: string, tone: AttentionLine['tone'], title: string, detail: string, href?: string) => {
    if (when) lines.push({ key, tone, title, detail, ...(href ? { href } : {}) });
  };
  const of = <T>(part: Part<T> | undefined, say: (figures: T) => void) => {
    const figures = shown(part);
    if (figures !== null) say(figures);
  };
  const { overview, scopes, billing, spend, roi, orders, guarantees, insurance, vehicles } = sections;
  const pm = (path: string) => pmLink(overview?.mappingId, path);
  const project = overview?.project.id;
  const bills = (path: string, isOpen = opens.bills) => (project && isOpen ? `/bill-tracking/${path}${path.includes('?') ? '&' : '?'}project=${encodeURIComponent(project)}` : undefined);

  of(overview?.contract, (contract) => {
    if (contract?.daysLeft != null) add(contract.daysLeft < 0, 'end', 'danger', `End date passed ${many(-contract.daysLeft, 'day')} ago`, `The project was to end on ${dayText(contract.ends)}.`, pmLink(overview?.mappingId, ''));
  });
  of(guarantees?.guarantees, (figures) => {
    add(figures.expired > 0, 'bg-expired', 'danger', `${many(figures.expired, 'bank guarantee')} past expiry`, 'Still recorded as running: extend, or record the release.', '/bank-guarantee/register');
    add(figures.soon > 0, 'bg-soon', 'warning', `${many(figures.soon, 'bank guarantee')} expiring within ${SOON_DAYS} days`, upNext(figures.next), '/bank-guarantee/register');
  });
  of(guarantees?.credits, (figures) => add(figures.overdue > 0, 'lc-overdue', 'danger', `${many(figures.overdue, 'letter of credit', 'letters of credit')} past the payment due date`, `${formatINRCompact(figures.overdueAmount)} accepted and not paid.`, '/letter-of-credit/register'));
  of(insurance?.policies, (figures) => {
    add(figures.expired > 0, 'policy-expired', 'danger', `${many(figures.expired, 'insurance policy', 'insurance policies')} expired`, 'Renew, or close the policy if the cover is no longer needed.', '/insurance/project/all-policies');
    add(figures.soon > 0, 'policy-soon', 'warning', `${many(figures.soon, 'insurance policy', 'insurance policies')} expiring within ${SOON_DAYS} days`, upNext(figures.next), '/insurance/project/all-policies');
    add(figures.inForce === 0 && figures.expired === 0, 'policy-none', 'warning', 'No project insurance in force', 'No policy in Insurance names this project.', '/insurance/project/all-policies');
  });
  of(insurance?.licences, (figures) => add(figures.toRenew > 0, 'licence', figures.expired > 0 ? 'danger' : 'warning', `${many(figures.toRenew, 'licence')} to renew`, figures.expired > 0 ? `${figures.expired} already expired.` : upNext(figures.next), '/insurance/licences'));
  of(billing?.billing, (figures) => {
    add(figures.overdue > 0, 'overdue', 'danger', `${formatINRCompact(figures.overdue)} overdue from the client`, 'Outstanding on bills past their due date.', bills('outstanding?fy=all&chip=overdue'));
    add(figures.retentionOverdue > 0, 'retention', 'warning', `${formatINRCompact(figures.retentionOverdue)} of retention overdue for release`, 'Its expected release date has passed.', bills('retention', opens.retention));
    add(figures.unraised.count > 0, 'unraised', 'warning', `${many(figures.unraised.count, 'bill')} not raised yet`, `${formatINRCompact(figures.unraised.net)} still being prepared, in none of the billed figures.`, bills('bills?fy=all&raised=0'));
  });
  of(spend?.site, (figures) => {
    if (figures) add(figures.balance < 0, 'site', 'warning', `The site account is ${formatINRCompact(-figures.balance)} short`, 'The site has spent more than it has received.', '/site-account-statement');
  });
  of(orders?.orders, (figures) => add(figures.late > 0, 'po-late', 'warning', `${many(figures.late, 'purchase order')} past the delivery date`, 'Issued, and not fully received.', pm('purchase-orders')));
  of(vehicles?.papers, (figures) => {
    const uninsured = figures.uninsured ?? 0;
    add(uninsured > 0, 'uninsured', 'danger', `${many(uninsured, 'vehicle')} without valid insurance`, 'Expired, or no policy on record.', '/vehicle-management/insurance');
    // The insurance is told apart above, so it is not counted again here.
    const others = Math.max(0, figures.expired + figures.missing - uninsured);
    add(others > 0, 'papers', 'warning', `${many(others, 'vehicle paper')} expired or missing`, 'PUC, fitness, road tax or permit.', '/vehicle-management/renewals');
  });
  of(roi?.roi, (figures) => {
    const names = figures?.statement.isCharged ? figures.statement.unrated : [];
    add(names.length > 0, 'cc-rate', 'warning', `No interest rate for ${names.join(', ')}`, 'The CC money in this project bears less interest in the ROI than it should. Record the rate in Bank Balance.', '/bank-balance/interest-rate');
  });
  of(overview?.controls, (figures) => {
    const late = figures.kinds.filter((kind) => kind.overdue > 0);
    const count = late.reduce((total, kind) => total + kind.overdue, 0);
    add(count > 0, 'controls', 'warning', `${many(count, 'open record')} past the due date in Project Controls`, `${late.map((kind) => `${kind.kind}: ${kind.overdue}`).join(', ')}.`, pm('controls'));
    add(figures.lateMilestones > 0, 'milestones', 'warning', `${many(figures.lateMilestones, 'milestone')} missed`, 'The forecast date has passed and it is not achieved.', pm('controls/milestones'));
  });
  for (const scope of scopes?.scopes ?? []) {
    const behind = scope.aheadPoints === null ? 0 : -scope.aheadPoints;
    add(behind >= BEHIND_POINTS, `behind-${scope.key}`, 'warning', `${SCOPE_NAME[scope.key]} is ${behind.toLocaleString('en-IN')} points behind the plan`, `${scope.donePct ?? 0}% done, against the projections in Daily Progress.`, pm(scope.key));
  }
  return [...lines.filter((line) => line.tone === 'danger'), ...lines.filter((line) => line.tone === 'warning')];
}

/* ── Money in and out, month by month ────────────────────────────────────────────────────────── */

export interface MoneyMonth {
  month: string;
  billed: number | null;
  received: number | null;
  spent: number | null;
}

/** The twelve months ending with `today`'s. A side that is not known is null, which is not zero. */
export function moneyMonths(billing: { month: string; billed: number; received: number }[] | null, spending: { month: string; paid: number }[] | null, today: string): MoneyMonth[] {
  const [year, month] = today.split('-').map(Number) as [number, number];
  const bills = new Map(billing?.map((entry) => [entry.month, entry]));
  const paid = new Map(spending?.map((entry) => [entry.month, entry.paid]));
  return Array.from({ length: 12 }, (_, index) => {
    const at = new Date(Date.UTC(year, month - 12 + index, 1)).toISOString().slice(0, 7);
    return { month: at, billed: billing ? bills.get(at)?.billed ?? 0 : null, received: billing ? bills.get(at)?.received ?? 0 : null, spent: spending ? paid.get(at) ?? 0 : null };
  });
}
