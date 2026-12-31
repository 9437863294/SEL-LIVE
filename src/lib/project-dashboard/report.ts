/**
 * The Project Dashboard as a report: what is on the page, once, in the order it is read. Both files
 * are made from this (`report-sheets.ts` for Excel, `report-print.ts` for paper), so the two always
 * agree. It holds what the page was sent and nothing more: a part that is closed to this person, or
 * that could not be read, is named as such in the file and never written as a zero.
 *
 * Pure: no Firebase, no React.
 */

import { formatINRCompact } from '../bill-tracking/money.ts';
import { attentionLines, moneyMonths, type AttentionLine, type MoneyMonth } from './attention.ts';
import { SECTION_NAMES, SECTION_TITLE, SOON_DAYS, contractWorth, projectReturn, shown, type BillingFigures, type DashboardSections, type Line, type NextDate, type Part, type SectionName } from './figures.ts';
import { missingRate } from './roi-settings.ts';
import { scopesTotal, type ScopeStatus, type ScopesTotal } from './scopes.ts';

export interface ReportFigure {
  label: string;
  kind: 'money' | 'count' | 'percent' | 'date' | 'text';
  /** Null where it is not known; `note` then says why. */
  value: number | string | null;
  note?: string;
  tone?: 'danger' | 'warning';
}

/** One register behind the project. Its first figure is the one that stands for it. */
export interface ReportModule {
  title: string;
  figures: ReportFigure[];
  /** Why it has no figures. */
  without?: 'none' | 'closed' | 'failed';
  remark?: string;
}

export interface ProjectReport {
  project: string;
  facts: ReportFigure[];
  /** The strip at the top of the page, in its order. */
  money: ReportFigure[];
  /** What the ROI is a percentage of, and what is taken off it. */
  roiNote: string;
  /** What the page says under that strip and under its charts. */
  moreMoney: ReportFigure[];
  work: ScopeStatus[];
  workTotal: ScopesTotal | null;
  /** "Without Civil", where a scope is closed: the total is then not of all three. */
  workNote: string;
  /** Null when no section has been read. */
  attention: AttentionLine[] | null;
  /** The last twelve months; empty when neither side is known. */
  months: MoneyMonth[];
  heads: Line[] | null;
  categories: BillingFigures['categories'] | null;
  ageing: BillingFigures['ageing'] | null;
  modules: ReportModule[];
  /** What is not in this report or not up to date in it, and why, a line each. */
  missing: string[];
}

const count = (value: number): string => value.toLocaleString('en-IN');
const many = (value: number, one: string, more = `${one}s`): string => `${count(value)} ${value === 1 ? one : more}`;

const money = (label: string, value: number | null, more: Partial<ReportFigure> = {}): ReportFigure => ({ label, kind: 'money', value, ...more });
const number = (label: string, value: number, more: Partial<ReportFigure> = {}): ReportFigure => ({ label, kind: 'count', value, ...more });
const date = (label: string, next: NextDate | null): ReportFigure => ({ label, kind: 'date', value: next?.date ?? null, note: next ? next.what || undefined : 'None' });
/** A count that is a warning as soon as there is one. */
const alarm = (label: string, value: number, tone: 'danger' | 'warning'): ReportFigure => number(label, value, value > 0 ? { tone } : {});
const names = (lines: readonly Line[]): string => lines.map((line) => `${line.label} ${count(line.count)}`).join(', ');

/** `stale` are the sections whose figures are older ones, held because reading them again failed. */
export function projectReport(sections: Partial<DashboardSections>, project: { name: string; code: string | null }, today: string, stale: readonly SectionName[] = []): ProjectReport {
  const { overview, scopes, billing, spend, roi, orders, guarantees, insurance, vehicles, people } = sections;
  const contract = shown(overview?.contract);
  const bills = shown(billing?.billing);
  const spending = shown(spend?.spend);
  const spentLeftOut = spend?.spend.state === 'shown' ? spend.spend.leftOut : 0;

  /** Why a figure of this section is not here. The file is read by others than its maker, so it never says "you". */
  const absent = (section: SectionName, part?: Part<unknown>): string => (!sections[section] ? 'Could not be read' : part?.state === 'closed' ? `Not open. It takes ${part.needs}.` : 'Not recorded');

  /* The strip */
  const worth = contractWorth(scopes ?? null, overview ?? null);
  const work = scopes?.scopes ?? [];
  const workTotal = work.length ? scopesTotal(work) : null;
  const back = projectReturn(billing, spend, roi);
  const its = shown(roi?.roi);
  const noRate = its && missingRate(its);
  const netTone = back && back.net < 0 ? { tone: 'danger' as const } : {};
  const without = scopes?.closed.length ? `Without ${scopes.closed.join(' and ')}` : '';
  const strip: ReportFigure[] = [
    money('Contract value', worth.value, worth.value === null ? { note: !shown(scopes?.boq) ? absent('scopes', scopes?.boq) : overview ? 'No priced BOQ' : 'No priced BOQ. What was typed on the project could not be read' } : { note: worth.source === 'typed' ? 'As entered on the project' : worth.unpriced ? `Without ${many(worth.unpriced, 'unpriced BOQ line')}` : worth.other ? `With ${formatINRCompact(worth.other)} in other scopes` : 'Supply, Civil and Erection', ...(worth.source === 'boq' && worth.unpriced ? { tone: 'warning' as const } : {}) }),
    money('Billed, with GST', bills?.billed ?? null, bills ? { note: `${formatINRCompact(bills.taxable)} before GST` } : { note: absent('billing', billing?.billing) }),
    money('Received', bills?.received ?? null, bills ? { note: `${formatINRCompact(bills.collectedThisMonth)} this month` } : { note: absent('billing', billing?.billing) }),
    money('Outstanding', bills?.outstanding ?? null, bills ? (bills.overdue > 0 ? { note: `${formatINRCompact(bills.overdue)} overdue`, tone: 'danger' } : { note: 'Nothing overdue' }) : { note: absent('billing', billing?.billing) }),
    money('Spent', spending?.paid ?? null, spending ? (spentLeftOut ? { note: `Without ${many(spentLeftOut, 'requisition')} that ${spentLeftOut === 1 ? 'is' : 'are'} not open`, tone: 'warning' } : { note: `${formatINRCompact(spending.paidThisMonth)} this month` }) : { note: absent('spend', spend?.spend) }),
    money('Waiting to be paid', spending?.waiting ?? null, { note: spending ? many(spending.waitingCount, 'requisition') : absent('spend', spend?.spend) }),
    { label: 'ROI', kind: 'percent', value: back?.roiPct ?? null, note: back ? `${back.roiPct === null ? `${back.noReturn}. ` : ''}${formatINRCompact(back.net)} ${back.interest !== null ? 'after interest' : back.isBeforeInterest ? 'before interest' : 'received less spent'}` : spentLeftOut ? 'Not known in full' : 'Takes both Received and Spent', ...netTone },
    { label: 'Work done', kind: 'percent', value: workTotal?.donePct ?? null, note: workTotal ? without || (workTotal.total > 0 ? 'Of Supply, Civil and Erection' : 'No priced BOQ') : absent('scopes', scopes ? { state: 'closed', needs: scopes.closed.map((name) => `Project Management › ${name}`).join(' or ') } : undefined) },
  ];
  const moreMoney: ReportFigure[] = [
    ...(back && bills && spending ? [money('Received less spent', Math.round((bills.received - spending.paid) * 100) / 100, bills.received < spending.paid ? { tone: 'danger' } : {})] : []),
    ...(back && back.interest !== null && its ? [money('Paid from CC accounts', its.statement.ccSpent), money('CC money in the project now', Math.max(0, its.statement.balance), its.statement.balance < 0 ? { note: `${formatINRCompact(-its.statement.balance)} received ahead` } : {}), money('Interest on CC money so far', back.interest, noRate ? { note: noRate.text, tone: 'warning' } : {}), money('Left after interest', back.net, netTone)] : []),
    ...(bills
      ? [
          money('Billed before GST', bills.taxable), money('Received this month', bills.collectedThisMonth), money('Overdue from the client', bills.overdue, bills.overdue > 0 ? { tone: 'danger' } : {}), money('Retention held by the client', bills.retentionHeld),
          money('Retention overdue for release', bills.retentionOverdue, bills.retentionOverdue > 0 ? { tone: 'warning' } : {}), number('Bills awaiting certification', bills.awaitingCertification),
          money('Bills not raised yet', bills.unraised.net, { note: `${many(bills.unraised.count, 'bill')}, in none of the billed figures` }),
        ]
      : []),
    ...(spending ? [money('Spent this month', spending.paidThisMonth)] : []),
  ];

  /* The registers behind it */
  const register = <T,>(title: string, section: SectionName, part: Part<T> | undefined, say: (figures: T) => ReportFigure[]): ReportModule => {
    if (!part) return { title, figures: [], without: 'failed' };
    if (part.state === 'closed') return { title, figures: [], without: 'closed', remark: part.needs };
    const figures = say(part.figures);
    const remark = part.leftOut ? `Without ${count(part.leftOut)} that ${part.leftOut === 1 ? 'is' : 'are'} not open` : undefined;
    return figures.length ? { title, figures, remark } : { title, figures: [], without: 'none', remark };
  };
  const soon = `Expiring in ${SOON_DAYS} days`;
  const modules: ReportModule[] = [
    register('Bank guarantees', 'guarantees', guarantees?.guarantees, (bg) => {
      const asked = bg.requests ? [money('Requested', bg.requested, { note: many(bg.requests, 'request') })] : [];
      return bg.running ? [money('In guarantees', bg.amount), number('Running', bg.running), money('Margin blocked', bg.margin), alarm('Past expiry', bg.expired, 'danger'), alarm(soon, bg.soon, 'warning'), date('Next expiry', bg.next), { label: 'By purpose', kind: 'text', value: bg.purposes.map((line) => `${line.label} ${formatINRCompact(line.amount)}`).join(', ') }, ...asked] : asked;
    }),
    register('Letters of credit', 'guarantees', guarantees?.credits, (lc) =>
      lc.running ? [money('In letters of credit', lc.amount), number('Running', lc.running), money('Accepted, not paid', lc.outstanding), number('Overdue', lc.overdue, lc.overdue ? { note: `${formatINRCompact(lc.overdueAmount)} not paid`, tone: 'danger' } : {}), date('Next payment', lc.next)] : []),
    register('Insurance policies', 'insurance', insurance?.policies, (cover) => {
      if (!cover.inForce && !cover.expired) return [];
      const recorded = (label: string, value: number) => (value > 0 ? money(label, value) : money(label, null, { note: cover.inForce ? 'Not recorded' : 'None' }));
      const [insured, inForce] = [recorded('Sum insured', cover.sumInsured), number('In force', cover.inForce)];
      return [...(cover.sumInsured > 0 ? [insured, inForce] : [inForce, insured]), recorded('Premium', cover.premium), alarm('Expired', cover.expired, 'danger'), alarm(soon, cover.soon, 'warning'), date('Next expiry', cover.next)];
    }),
    register('Licences', 'insurance', insurance?.licences, (held) => (held.inForce || held.expired ? [number('In force', held.inForce), alarm('Expired', held.expired, 'danger'), alarm('To renew', held.toRenew, 'warning'), date('Next expiry', held.next)] : [])),
    register('Vehicles', 'vehicles', vehicles?.vehicles, (fleet) =>
      fleet.total ? [number('Running', fleet.active), number('Assigned', fleet.total), number('Under maintenance', fleet.maintenance), number('On a trip now', fleet.onTrip), { label: 'By type', kind: 'text', value: names(fleet.types) }] : []),
    register('Vehicle papers', 'vehicles', vehicles?.papers, (papers) => {
      const due = papers.expired + papers.missing;
      const isClosed = papers.insured === null || papers.uninsured === null;
      // With the insurance closed, nought on the others is not "nothing recorded", unless there is no vehicle at all.
      if (!due && !papers.soon && !papers.insured && !papers.uninsured && (!isClosed || shown(vehicles?.vehicles)?.total === 0)) return [];
      return [alarm('Expired or not recorded', due, 'danger'), alarm(soon, papers.soon, 'warning'), ...(papers.insured === null || papers.uninsured === null ? [{ label: 'Vehicle insurance', kind: 'text' as const, value: 'Not open' }] : [number('Vehicles insured', papers.insured), alarm('Vehicles not insured', papers.uninsured, 'danger')])];
    }),
    register('Company-vehicle trips', 'vehicles', vehicles?.trips, (trips) => (trips.month || trips.now ? [number('Trips this month', trips.month), number('On the road now', trips.now), number('Km this month', Math.round(trips.km), { note: 'On settled trips' }), money('Cost this month', trips.cost, { note: 'On settled trips' })] : [])),
    register('Employees', 'people', people?.staff, (staff) => (staff.working ? [number('Working', staff.working, people?.match === 'name' ? { note: 'Matched by name only' } : {}), { label: 'By department', kind: 'text', value: names(staff.departments) }] : [])),
    register('People on site', 'people', people?.labour, (labour) => (labour ? [number('Counted', labour.people), { label: 'In the daily report of', kind: 'date', value: labour.date }] : [])),
    register('Hiring', 'people', people?.vacancies, (hiring) => (hiring.positions ? [number('Positions to fill', hiring.positions), number('Requirements', hiring.requirements)] : [])),
    register('Purchase orders', 'orders', orders?.orders, (placed) =>
      placed.count || placed.drafts ? [money('Ordered', placed.value), number('Orders', placed.count), money('Received at site', placed.received), money('Still to come', Math.max(0, placed.value - placed.received)), alarm('Late', placed.late, 'warning'), number('Drafts', placed.drafts)] : []),
    register('Subcontract work orders', 'orders', orders?.workOrders, (given) => (given.count ? [money('Value', given.value), number('Work orders', given.count), money('Billed by them', given.billed), money('Left to bill', given.balance)] : [])),
    register('Subcontractor bills', 'orders', orders?.bills, (waiting) => (waiting.pending ? [money('In approval', waiting.pendingAmount), number('Bills', waiting.pending)] : [])),
    register('Site account', 'spend', spend?.site, (site) => (site ? [money('In hand', site.balance, site.balance < 0 ? { tone: 'danger' } : {}), money('Received by the site', site.received), money('Spent by the site', site.spent), { label: 'Last expense', kind: 'date', value: site.lastSpent, note: site.lastSpent ? undefined : 'None' }] : [])),
    register('Risks, quality and safety', 'overview', overview?.controls, (controls) => {
      if (!controls.kinds.length && !controls.nextMilestone && !controls.lateMilestones) return [];
      const open = controls.kinds.filter((kind) => kind.open > 0);
      return [
        number('Open records', open.reduce((total, kind) => total + kind.open, 0)), alarm('Overdue', open.reduce((total, kind) => total + kind.overdue, 0), 'warning'),
        ...(open.length ? [{ label: 'By kind', kind: 'text' as const, value: open.map((kind) => `${kind.kind} ${count(kind.open)}`).join(', ') }] : []), date('Next milestone', controls.nextMilestone), alarm('Milestones missed', controls.lateMilestones, 'danger'),
      ];
    }),
  ];
  const unlinked = people?.match === 'none' && people.staff.state === 'shown';

  /* What is not here */
  const closedMoney = [billing?.billing, spend?.spend].flatMap((part, index) => (part?.state === 'closed' ? [`${index ? 'Spending' : 'Billing'} (${part.needs})`] : []));
  const closedFacts = overview?.contract.state === 'closed' ? [`Client, manager and dates (${overview.contract.needs})`] : [];
  // Closed for want of billing or spending, it goes without saying: those are in the list.
  const closedRoi = roi?.roi.state === 'closed' && !closedMoney.length ? [`Interest on CC money (${roi.roi.needs})`] : [];
  const closed = [...closedFacts, ...closedMoney, ...closedRoi, ...(scopes?.closed ?? []).map((name) => `${name} (Project Management › ${name})`), ...modules.flatMap((entry) => (entry.without === 'closed' ? [`${entry.title} (${entry.remark})`] : []))];
  /** Sections that are more than their registers, and then each register by its own name. */
  const failed = [...(['overview', 'scopes', 'billing', 'spend', 'roi'] as const).flatMap((name) => (sections[name] ? [] : [SECTION_TITLE[name]])), ...modules.flatMap((entry) => (entry.without === 'failed' ? [entry.title] : []))];
  const missing = [
    ...(failed.length ? [`Could not be read when this was made: ${failed.join('; ')}.`] : []),
    ...(stale.length ? [`Older figures, because these could not be read again: ${stale.map((name) => SECTION_TITLE[name]).join(', ')}.`] : []),
    ...(closed.length ? [`Not open to the person who made this: ${closed.join('; ')}.`] : []),
    ...(unlinked ? ['Employees are not counted: no greytHR project value is linked to this project.'] : []),
  ];

  const about = overview?.project;
  const facts: ReportFigure[] = [
    { label: 'Site code', kind: 'text', value: about?.code ?? project.code },
    { label: 'Site', kind: 'text', value: about?.site ?? null },
    { label: 'Client', kind: 'text', value: contract?.client ?? null },
    { label: 'Manager', kind: 'text', value: contract?.manager ?? null },
    { label: 'Start', kind: 'date', value: contract?.starts ?? null },
    { label: 'End', kind: 'date', value: contract?.ends ?? null, note: contract?.daysLeft == null || !contract.ends ? undefined : contract.daysLeft < 0 ? `${many(-contract.daysLeft, 'day')} past` : `${many(contract.daysLeft, 'day')} left` },
    { label: 'Status', kind: 'text', value: contract?.status ?? about?.status ?? null },
  ];

  return {
    project: about?.name ?? project.name,
    facts: facts.filter((fact) => fact.value !== null && fact.value !== ''),
    money: strip,
    roiNote: back ? `ROI is received less spent${back.interest === null ? '' : ' and the interest on the bank’s CC money in the project'}, as a percentage of ${back.measuredOn}.${back.isBeforeInterest ? ' Interest on CC money is not in it.' : ''}` : '',
    moreMoney,
    work,
    workTotal,
    workNote: without,
    attention: SECTION_NAMES.every((name) => !sections[name]) ? null : attentionLines(sections),
    months: bills || spending ? moneyMonths(bills?.months ?? null, spending?.months ?? null, today) : [],
    heads: spending?.heads ?? null,
    categories: bills?.categories ?? null,
    // Bill Tracking calls its ages "31–60"; beside other lists that needs its unit.
    ageing: bills?.ageing.map((bucket) => ({ ...bucket, label: /^[\d–+-]+$/.test(bucket.label) ? `${bucket.label} days` : bucket.label })) ?? null,
    // Nobody is "none" when they could not be counted: the last line of `missing` says so instead.
    modules: modules.filter((entry) => !(unlinked && entry.title === 'Employees' && entry.without === 'none')),
    missing,
  };
}

/** "Project dashboard - BOUDH-PHULBANI - 2026-12-31": what the file is called, without what a name cannot hold. */
export const reportName = (project: string, today: string): string => `Project dashboard - ${project.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)} - ${today}`;
