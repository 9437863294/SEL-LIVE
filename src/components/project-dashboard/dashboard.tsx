'use client';

/**
 * Project Dashboard (`/project-dashboard`): one project on one page, from every module.
 *
 * Read from the top it answers: what is the money doing, how far have Supply, Civil and Erection
 * come, what needs attention, then what stands behind the project: guarantees, insurance, vehicles,
 * people, orders. Figures and charts only; the records themselves are on their modules' pages, one
 * link away. Each section is asked for on its own and answers to its own module's rights.
 */

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { FolderKanban, RefreshCw, Settings2, TrendingUp } from 'lucide-react';

import { Amount, BtEmpty, BtError, percentText } from '@/components/bill-tracking/bt-ui';
import { ChartPanel, ChartSkeleton } from '@/components/bill-tracking/chart-panel';
import { DprFindingsList, DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader, SectionHeader, type HeaderMeta } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { attentionLines, dayText, moneyMonths, pmLink, type BillPages } from '@/lib/project-dashboard/attention';
import { SECTION_NAMES, SECTION_TITLE, SOON_DAYS, contractWorth, foldLines, noReturnText, projectReturn, shown, type DashboardSections } from '@/lib/project-dashboard/figures';
import { AGAINST_WORDS, ROI_RIGHT, ROI_SETTINGS_RIGHT } from '@/lib/project-dashboard/roi-settings';
import { scopesTotal } from '@/lib/project-dashboard/scopes';
import { cn } from '@/lib/utils';

import { useProjectSections, type Loaded, type Sections } from './api';
import { ExportMenu } from './export-menu';
import { Panels } from './panels';
import { Closed, Nothing, ScopeCard } from './parts';
import { ProjectPicker, useProjectChoice } from './project-choice';

/* The chart library is most of the page's script, so it comes in its own chunk, behind the figures. */
const loadCharts = () => import('@/components/bill-tracking/dashboard-charts');
const loadMoneyChart = () => import('./money-chart');
const RankedBars = dynamic(() => loadCharts().then((module) => module.RankedBars), { ssr: false, loading: () => <ChartSkeleton /> });
const AgeingChart = dynamic(() => loadCharts().then((module) => module.AgeingChart), { ssr: false, loading: () => <ChartSkeleton /> });
const MoneyChart = dynamic(() => loadMoneyChart().then((module) => module.MoneyChart), { ssr: false, loading: () => <ChartSkeleton /> });

/** Bars that fit a chart's height with a name of two lines each. */
const RANKED = 7;

const count = (value: number) => value.toLocaleString('en-IN');
const many = (value: number, one: string, more = `${one}s`) => `${count(value)} ${value === 1 ? one : more}`;

/* ── The headline ────────────────────────────────────────────────────────────────────────────── */

/** Dots of the strip: decorative, the label says what the figure is. */
const DOT = { plain: '#64748b', in: '#1baf7a', out: '#eb6834', bill: '#2a78d6', bad: '#e11d48' } as const;

function Headline({ sections }: { sections: Sections }) {
  const { overview, billing, spend, roi, scopes } = sections;
  const bills = shown(billing.data?.billing);
  const spending = shown(spend.data?.spend);
  const boq = shown(scopes.data?.boq);
  const contract = contractWorth(scopes.data, overview.data);
  const work = scopes.data?.scopes.length ? scopesTotal(scopes.data.scopes) : null;
  /** Requisitions of the project this person may not see: the spending is then a part of it, and says so. */
  const spentLeftOut = spend.data?.spend.state === 'shown' ? spend.data.spend.leftOut : 0;

  /** A figure that is loading, failed or closed says which, and is never a zero. */
  const say = (section: Loaded<unknown>, figure: number | null | undefined, missing: string) =>
    figure !== null && figure !== undefined ? <Amount value={figure} compact /> : section.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{section.error ? 'Not loaded' : missing}</span>;
  const closed = <T,>(part: { state: string } | undefined, then: T, otherwise: T) => (part?.state === 'closed' ? then : otherwise);

  // Not before the interest is known: the figure would show one return and then another.
  const back = roi.loading ? null : projectReturn(billing.data, spend.data, roi.data);
  return (
    <DprStatStrip label="The project's money" columns={8}>
      <DprStat
        accent={DOT.plain}
        label="Contract value"
        // Only a BOQ known to have no value waits for what was typed on the project.
        value={say(boq && contract.source !== 'boq' ? overview : scopes, contract.value, closed(scopes.data?.boq, 'Not open to you', 'No priced BOQ'))}
        detail={
          contract.source === 'boq'
            ? contract.unpriced > 0 ? <span className="text-amber-700">Without {many(contract.unpriced, 'unpriced BOQ line')}</span> : contract.other > 0 ? <>With <Amount value={contract.other} compact /> in other scopes</> : 'Supply, Civil and Erection'
            : contract.source === 'typed' ? 'As entered on the project' : undefined
        }
      />
      <DprStat accent={DOT.bill} label="Billed, with GST" value={say(billing, bills?.billed, 'Not open to you')} detail={bills ? <><Amount value={bills.taxable} compact /> before GST</> : undefined} />
      <DprStat accent={DOT.in} label="Received" value={say(billing, bills?.received, 'Not open to you')} detail={bills ? <><Amount value={bills.collectedThisMonth} compact /> this month</> : undefined} />
      <DprStat
        accent={bills?.overdue ? DOT.bad : DOT.bill}
        label="Outstanding"
        value={say(billing, bills?.outstanding, 'Not open to you')}
        detail={bills ? bills.overdue > 0 ? <span className="text-rose-700"><Amount value={bills.overdue} compact /> overdue</span> : 'Nothing overdue' : undefined}
      />
      <DprStat accent={DOT.out} label="Spent" value={say(spend, spending?.paid, 'Not open to you')} detail={spending ? spentLeftOut > 0 ? <span className="text-amber-700">Without {many(spentLeftOut, 'requisition')} not open to you</span> : <><Amount value={spending.paidThisMonth} compact /> this month</> : undefined} />
      <DprStat accent={DOT.out} label="Waiting to be paid" value={say(spend, spending?.waiting, 'Not open to you')} detail={spending ? many(spending.waitingCount, 'requisition') : undefined} />
      <DprStat
        accent={back && back.net < 0 ? DOT.bad : DOT.in}
        label="ROI"
        value={
          back ? (
            <span className="inline-flex items-center gap-1.5">
              {back.roiPct === null ? <span className="text-sm font-medium text-muted-foreground">{noReturnText(back.against)}</span> : <span className={cn(back.net < 0 && 'text-rose-600')}>{percentText(back.roiPct)}</span>}
              <InfoTip label="About ROI">
                Received less spent{back.interest === null ? '' : <>, less <Amount value={back.interest} compact /> interest on the bank&apos;s CC money in the project</>}, as a percentage of {AGAINST_WORDS[back.against]}. Received is the client&apos;s payments verified in Bill Tracking, with GST and after their deductions. Spent is what Daily Requisition has paid; what is waiting to be paid is not in it.
                {back.isShort ? ' A CC account has no interest rate in Bank Balance for some of the time, so the interest is less than it should be.' : back.isBeforeInterest ? ' Interest on CC money is not in this figure.' : ''}
              </InfoTip>
            </span>
          ) : billing.loading || spend.loading || roi.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{billing.error || spend.error ? 'Not loaded' : spentLeftOut > 0 ? 'Not known in full' : 'Not open to you'}</span>
        }
        detail={back ? <><Amount value={back.net} compact signed /> {back.interest !== null ? 'after interest' : back.isBeforeInterest ? 'before interest' : 'received less spent'}</> : undefined}
      />
      <DprStat
        accent={DOT.plain}
        label="Work done"
        value={work ? percentText(work.donePct) : scopes.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{scopes.error ? 'Not loaded' : 'Not open to you'}</span>}
        detail={work ? scopes.data?.closed.length ? <span className="text-amber-700">Without {scopes.data.closed.join(' and ')}</span> : work.total > 0 ? boq?.other ? 'Of Supply, Civil and Erection' : 'Of the BOQ value' : 'No priced BOQ' : undefined}
      />
    </DprStatStrip>
  );
}

/* ── What needs attention ────────────────────────────────────────────────────────────────────── */

/** Lines shown before "Show all". */
const FIRST_LINES = 6;

function Attention({ sections, opens }: { sections: Sections; opens: BillPages }) {
  const [isWhole, setIsWhole] = useState(false);
  const lines = useMemo(() => {
    const here = Object.fromEntries(SECTION_NAMES.flatMap((name) => (sections[name].data ? [[name, sections[name].data]] : []))) as Partial<DashboardSections>;
    return attentionLines(here, opens);
  }, [sections, opens]);
  const waiting = SECTION_NAMES.some((name) => sections[name].loading);
  const failed = SECTION_NAMES.some((name) => sections[name].error);
  // Nothing found yet is not "nothing found".
  if (!lines.length && waiting) return <Skeleton className="h-20 w-full rounded-2xl" role="status" aria-label="Checking what needs attention" />;
  // One line more than fits is shown, rather than a button that hides a single line.
  const isLong = lines.length > FIRST_LINES + 1;
  const list = (
    <DprFindingsList
      title="Needs attention"
      total={lines.length}
      info={`Expired or overdue first, then what falls due within ${SOON_DAYS} days. Only the sections you may see are checked.`}
      empty={failed ? 'Nothing found in the sections that could be read. Some could not.' : 'Nothing is expired, overdue or due soon in what you may see.'}
      findings={(isLong && !isWhole ? lines.slice(0, FIRST_LINES) : lines).map(({ href, ...line }) => ({ ...line, action: href ? <Link href={href} className="ml-auto shrink-0 font-medium text-emerald-700 hover:underline" aria-label={`Open: ${line.title}`}>Open</Link> : undefined }))}
    />
  );
  if (!isLong) return list;
  return (
    <div className="space-y-2">
      {list}
      <Button type="button" variant="outline" size="sm" aria-expanded={isWhole} onClick={() => setIsWhole((value) => !value)}>
        {isWhole ? 'Show fewer' : `Show all ${lines.length}`}
      </Button>
    </div>
  );
}

/* ── Supply, Civil and Erection ──────────────────────────────────────────────────────────────── */

function WorkStatus({ sections, onRetry }: { sections: Sections; onRetry: () => void }) {
  const { scopes, overview } = sections;
  const total = scopes.data?.scopes.length ? scopesTotal(scopes.data.scopes) : null;
  const mappingId = overview.data?.mappingId;
  return (
    <section aria-label="Work status">
      <SectionHeader
        title="Work status"
        descriptionAs="info"
        description="In rupees of the BOQ, as each scope's own page in Project Management has it. Supply is done when it is received at site on a GRN. Civil and Erection are done as recorded in Daily Progress, or as certified in a JMC where that is more."
        badge={total && total.total > 0 ? <span className="text-xs font-medium text-muted-foreground"><Amount value={total.done} compact /> done of <Amount value={total.total} compact />, <Amount value={total.left} compact /> left{scopes.data?.closed.length ? `, without ${scopes.data.closed.join(' and ')}` : ''}</span> : null}
      />
      {scopes.data ? (
        <>
          {scopes.data.scopes.length ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {scopes.data.scopes.map((scope) => (
                <ScopeCard key={scope.key} scope={scope} href={pmLink(mappingId, scope.key)} />
              ))}
            </div>
          ) : null}
          {scopes.data.closed.length ? (
            <div className="mt-2">
              <Closed needs={scopes.data.closed.map((name) => `Project Management › ${name}`).join(' and ')} />
            </div>
          ) : null}
        </>
      ) : scopes.error ? (
        <BtError message={scopes.error} onRetry={onRetry} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" role="status" aria-label="Loading the work status">
          {[0, 1, 2].map((card) => (
            <Skeleton key={card} className="h-56 rounded-xl" />
          ))}
        </div>
      )}
    </section>
  );
}

/* ── Charts ──────────────────────────────────────────────────────────────────────────────────── */

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function Charts({ sections, projectId, opens }: { sections: Sections; projectId: string; opens: BillPages }) {
  const { can } = useAuthorization();
  const { billing, spend } = sections;
  const bills = shown(billing.data?.billing);
  const spending = shown(spend.data?.spend);
  const months = useMemo(() => moneyMonths(bills?.months ?? null, spending?.months ?? null, today()), [bills, spending]);
  const billsOf = (path: string, more = '') => (opens.bills ? `/bill-tracking/${path}?fy=all&project=${encodeURIComponent(projectId)}${more}` : undefined);
  /** The bars leave out bills not raised yet, so the register they open does too. */
  const raised = bills?.unraised.count ? '&raised=1' : '';
  const isReady = !billing.loading && !spend.loading;
  if (isReady && !bills && !spending) return null;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <ChartPanel title="Billed, received and spent" description="The last twelve months. Billed is the net bill, by bill date. Received is by the date of the receipt, and spent by the date of the last payment on each requisition.">
        {isReady ? <MoneyChart data={months} /> : <ChartSkeleton />}
      </ChartPanel>
      {spending || spend.loading ? (
        <ChartPanel title="Spent by head of account" description="Paid so far in Daily Requisition, by the head of account on the expense request. Requisitions without a request have none." href={['Reports', 'Entry Sheet'].some((page) => can('View', `Daily Requisition.${page}`)) ? '/daily-requisition/reports/project-analysis?period=all' : undefined}>
          {spending ? <RankedBars valueLabel="Spent" empty="Nothing has been paid on this project yet." data={foldLines(spending.heads, RANKED).map((line) => ({ key: line.label, label: line.label, value: line.amount }))} /> : <ChartSkeleton />}
        </ChartPanel>
      ) : null}
      {bills || billing.loading ? (
        <>
          <ChartPanel title="Net billed by category" description="In all years, by main category." href={billsOf('bills', raised)}>
            {bills ? <RankedBars valueLabel="Net billed" empty="Nothing has been billed on this project yet." data={bills.categories.slice(0, RANKED).map((row) => ({ key: row.key, label: row.label, value: row.amount, href: billsOf('bills', `&category=${encodeURIComponent(row.key)}${raised}`) }))} /> : <ChartSkeleton />}
          </ChartPanel>
          <ChartPanel
            title="Outstanding by age"
            description="On bills of every year, by how long they have been owed. Retention is what the client has deducted and not released."
            href={billsOf('outstanding')}
            footer={bills ? <>Retention held <Amount value={bills.retentionHeld} compact className="font-semibold" />, {many(bills.awaitingCertification, 'bill')} awaiting certification</> : undefined}
          >
            {!bills ? <ChartSkeleton /> : bills.ageing.some((bucket) => bucket.amount) ? <AgeingChart data={bills.ageing} hrefOf={(bucket) => billsOf('outstanding', `&ageing=${encodeURIComponent(bucket)}&basis=${encodeURIComponent(bills.ageingBasis)}`)} /> : <Nothing>Nothing is outstanding on this project.</Nothing>}
          </ChartPanel>
        </>
      ) : null}
    </div>
  );
}

/* ── The page ────────────────────────────────────────────────────────────────────────────────── */

function headerMeta(overview: DashboardSections['overview'] | null): HeaderMeta[] | undefined {
  if (!overview) return undefined;
  const contract = shown(overview.contract);
  const facts: (HeaderMeta | null)[] = [
    overview.project.code ? { label: 'Site code', value: overview.project.code } : null,
    overview.project.site ? { label: 'Site', value: overview.project.site } : null,
    contract?.client ? { label: 'Client', value: contract.client } : null,
    contract?.manager ? { label: 'Manager', value: contract.manager } : null,
    contract?.starts ? { label: 'Start', value: dayText(contract.starts) } : null,
    contract?.ends ? { label: 'End', value: dayText(contract.ends), hint: contract.daysLeft === null ? undefined : contract.daysLeft < 0 ? `${many(-contract.daysLeft, 'day')} past` : `${many(contract.daysLeft, 'day')} left` } : null,
  ];
  return facts.filter((fact): fact is HeaderMeta => fact !== null);
}

export default function ProjectDashboard() {
  const { can } = useAuthorization();
  const opensBills = can('View', 'Bill Tracking.Bills');
  const opensRetention = can('View', 'Bill Tracking.Retention');
  const opens = useMemo<BillPages>(() => ({ bills: opensBills, retention: opensRetention }), [opensBills, opensRetention]);
  const choice = useProjectChoice();
  const { choices, options, asked, chosen } = choice;
  const { sections, busy, readAt, reload } = useProjectSections(chosen?.id ?? null);

  // Fetched alongside the figures rather than once they arrive.
  useEffect(() => {
    void loadCharts();
    void loadMoneyChart();
  }, []);

  const failedNames = SECTION_NAMES.filter((name) => sections[name].error);
  const failed = failedNames.map((name) => SECTION_TITLE[name]);
  const stale = failedNames.some((name) => sections[name].data);
  const overview = sections.overview.data;
  const status = shown(overview?.contract)?.status ?? overview?.project.status ?? null;

  return (
    <main className="w-full space-y-4 px-2 py-4 sm:px-3 md:px-4">
      <PageHeader
        icon={FolderKanban}
        eyebrow={chosen ? 'Project Dashboard' : undefined}
        title={chosen?.name ?? 'Project Dashboard'}
        badge={chosen && status ? <StatusBadge status={status} /> : undefined}
        meta={chosen ? headerMeta(overview) : undefined}
        actions={
          <>
            <ProjectPicker choice={choice} />
            {chosen ? (
              <>
                {can('View', ROI_RIGHT, chosen.id) ? (
                  <Button asChild variant="outline" className="w-10 px-0 sm:w-auto sm:px-4">
                    <Link href={`/project-dashboard/roi?project=${encodeURIComponent(chosen.id)}`} aria-label="ROI, month by month">
                      <TrendingUp className="h-4 w-4" aria-hidden="true" />
                      <span className="ml-2 hidden sm:inline">ROI</span>
                    </Link>
                  </Button>
                ) : null}
                <ExportMenu sections={sections} project={chosen} readAt={readAt} busy={busy} />
                <Button type="button" variant="outline" size="icon" onClick={reload} disabled={busy} aria-label="Refresh the figures" title="Refresh the figures">
                  <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
                </Button>
              </>
            ) : null}
            {can('View', ROI_SETTINGS_RIGHT) || can('Edit', ROI_SETTINGS_RIGHT) ? (
              <Button asChild variant="outline" size="icon">
                <Link href="/project-dashboard/settings" aria-label="Settings" title="Settings">
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <BtError message={choices.error} onRetry={choices.refused ? undefined : choices.reload} />
      <BtError message={failed.length ? `${failed.join(', ')}: could not be read just now. ${stale ? 'Older figures are shown where there are any.' : 'What depends on it is left out.'}` : null} onRetry={reload} />

      {chosen ? (
        <>
          <Headline sections={sections} />
          <WorkStatus sections={sections} onRetry={reload} />
          <Attention key={chosen.id} sections={sections} opens={opens} />
          <Charts sections={sections} projectId={chosen.id} opens={opens} />
          <Panels sections={sections} onRetry={reload} />
        </>
      ) : choices.loading ? (
        <div className="space-y-4" role="status" aria-label="Loading">
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      ) : choices.error ? null : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <BtEmpty
            icon={FolderKanban}
            title={options.length === 0 ? 'No project is open to you here yet' : asked ? 'That project is not open to you, or no longer exists' : 'Choose a project'}
            description={options.length === 0 ? undefined : 'Pick one above to see its money, work, guarantees, insurance, vehicles and people on one page.'}
          />
        </div>
      )}
    </main>
  );
}
