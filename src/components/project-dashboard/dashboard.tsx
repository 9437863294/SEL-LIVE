'use client';

/**
 * Project Dashboard (`/project-dashboard`): one project on one page, from every module.
 *
 * Read from the top it answers: what is the money doing, how far have Supply, Civil and Erection
 * come, what needs attention, then what stands behind the project: guarantees, insurance, vehicles,
 * people, orders. Figures and charts only; the records themselves are on their modules' pages, one
 * link away. Each section is asked for on its own and answers to its own module's rights.
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FolderKanban, RefreshCw } from 'lucide-react';

import { Amount, BtEmpty, BtError, percentText } from '@/components/bill-tracking/bt-ui';
import { ChartPanel, ChartSkeleton } from '@/components/bill-tracking/chart-panel';
import { SearchSelect } from '@/components/driver-management/trips/trip-ui';
import { DprFindingsList, DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { PageHeader, SectionHeader, type HeaderMeta } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { attentionLines, dayText, moneyMonths, pmLink, type BillPages } from '@/lib/project-dashboard/attention';
import { SECTION_NAMES, SOON_DAYS, foldLines, shown, type DashboardSections, type NextDate, type Part, type ProjectChoice, type SectionName } from '@/lib/project-dashboard/figures';
import { scopesTotal } from '@/lib/project-dashboard/scopes';
import { projectSlugCanonical } from '@/lib/project-slug';
import { cn } from '@/lib/utils';

import { useProjectChoices, useProjectSections, type Loaded, type Sections } from './api';
import { Closed, FigureLines, FixLink, Nothing, PartView, ScopeCard, SectionPanel } from './parts';

/* The chart library is most of the page's script, so it comes in its own chunk, behind the figures. */
const loadCharts = () => import('@/components/bill-tracking/dashboard-charts');
const loadMoneyChart = () => import('./money-chart');
const RankedBars = dynamic(() => loadCharts().then((module) => module.RankedBars), { ssr: false, loading: () => <ChartSkeleton /> });
const AgeingChart = dynamic(() => loadCharts().then((module) => module.AgeingChart), { ssr: false, loading: () => <ChartSkeleton /> });
const MoneyChart = dynamic(() => loadMoneyChart().then((module) => module.MoneyChart), { ssr: false, loading: () => <ChartSkeleton /> });

/** Bars that fit a chart's height with a name of two lines each. */
const RANKED = 7;
const LAST_PROJECT = 'project-dashboard:last';

const readLast = () => {
  try {
    return window.localStorage.getItem(LAST_PROJECT);
  } catch {
    return null;
  }
};
const never = () => () => undefined;

const count = (value: number) => value.toLocaleString('en-IN');
const many = (value: number, one: string, more = `${one}s`) => `${count(value)} ${value === 1 ? one : more}`;
const nextText = (next: NextDate | null): ReactNode => (next ? <span title={`${next.what}: ${many(next.days, 'day')} left`}>{dayText(next.date)}</span> : '—');

/* ── The headline ────────────────────────────────────────────────────────────────────────────── */

/** Dots of the strip: decorative, the label says what the figure is. */
const DOT = { plain: '#64748b', in: '#1baf7a', out: '#eb6834', bill: '#2a78d6', bad: '#e11d48' } as const;

function Headline({ sections }: { sections: Sections }) {
  const { overview, billing, spend, scopes } = sections;
  const contract = shown(overview.data?.contract);
  const bills = shown(billing.data?.billing);
  const spending = shown(spend.data?.spend);
  const work = scopes.data?.scopes.length ? scopesTotal(scopes.data.scopes) : null;
  /** Requisitions of the project this person may not see: the spending is then a part of it, and says so. */
  const spentLeftOut = spend.data?.spend.state === 'shown' ? spend.data.spend.leftOut : 0;

  /** A figure that is loading, failed or closed says which, and is never a zero. */
  const say = (section: Loaded<unknown>, figure: number | null | undefined, missing: string) =>
    figure !== null && figure !== undefined ? <Amount value={figure} compact /> : section.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{section.error ? 'Not loaded' : missing}</span>;
  const closed = <T,>(part: { state: string } | undefined, then: T, otherwise: T) => (part?.state === 'closed' ? then : otherwise);

  const net = bills && spending && spentLeftOut === 0 ? bills.received - spending.paid : null;
  return (
    <DprStatStrip label="The project's money" columns={8}>
      <DprStat accent={DOT.plain} label="Contract value" value={say(overview, contract?.value, closed(overview.data?.contract, 'Not open to you', 'Not entered'))} detail={contract?.client ?? undefined} />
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
        accent={net !== null && net < 0 ? DOT.bad : DOT.in}
        label="Received less spent"
        value={net !== null ? <Amount value={net} compact signed /> : billing.loading || spend.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{billing.error || spend.error ? 'Not loaded' : spentLeftOut > 0 ? 'Not known in full' : 'Not open to you'}</span>}
        detail={net === null ? undefined : net < 0 ? 'More spent than received' : net > 0 ? 'More received than spent' : 'Equal so far'}
      />
      <DprStat
        accent={DOT.plain}
        label="Work done"
        value={work ? percentText(work.donePct) : scopes.loading ? <Skeleton className="h-5 w-20" /> : <span className="text-sm font-medium text-muted-foreground">{scopes.error ? 'Not loaded' : 'Not open to you'}</span>}
        detail={work ? scopes.data?.closed.length ? <span className="text-amber-700">Without {scopes.data.closed.join(' and ')}</span> : work.total > 0 ? 'Of the BOQ value' : 'No priced BOQ' : undefined}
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

/* ── What stands behind the project ──────────────────────────────────────────────────────────── */

/** A panel links to its register only for somebody who may open it. */
const openTo = (part: Part<unknown> | undefined, href: string | undefined) => (shown(part) !== null ? href : undefined);

function Panels({ sections, onRetry }: { sections: Sections; onRetry: () => void }) {
  const { guarantees, insurance, vehicles, people, orders, spend, overview } = sections;
  const mappingId = overview.data?.mappingId;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <SectionPanel title="Bank guarantees and LCs" description="Guarantees and letters of credit whose Project names this project." href={openTo(guarantees.data?.guarantees, '/bank-guarantee/register') ?? openTo(guarantees.data?.credits, '/letter-of-credit/register')} section={guarantees} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.guarantees} title="Bank guarantees">
              {(figures) =>
                figures.running || figures.requests ? (
                  <FigureLines
                    lines={[
                      { label: 'Running', value: <Amount value={figures.amount} compact />, note: count(figures.running) },
                      ...foldLines(figures.purposes, 3, 'Other purposes').map((line) => ({ label: line.label, value: <Amount value={line.amount} compact className="font-normal" />, note: count(line.count) })),
                      { label: 'Margin blocked', value: <Amount value={figures.margin} compact /> },
                      figures.expired > 0 && { label: 'Expired', value: count(figures.expired), tone: 'danger' },
                      { label: `Expiring in ${SOON_DAYS} days`, value: count(figures.soon), tone: figures.soon ? 'warning' : undefined },
                      { label: 'Next expiry', value: nextText(figures.next) },
                      figures.requests > 0 && { label: 'Requested, not issued', value: <Amount value={figures.requested} compact />, note: count(figures.requests) },
                    ]}
                  />
                ) : (
                  <Nothing>No bank guarantee names this project.</Nothing>
                )
              }
            </PartView>
            <PartView part={data.credits} title="Letters of credit">
              {(figures) =>
                figures.running ? (
                  <FigureLines
                    lines={[
                      { label: 'Running', value: <Amount value={figures.amount} compact />, note: count(figures.running) },
                      { label: 'Accepted, not paid', value: <Amount value={figures.outstanding} compact />, tone: figures.overdue ? 'danger' : undefined, note: figures.overdue ? `${count(figures.overdue)} overdue` : undefined },
                      { label: 'Next payment', value: nextText(figures.next) },
                    ]}
                  />
                ) : (
                  <Nothing>No letter of credit is running.</Nothing>
                )
              }
            </PartView>
          </>
        )}
      </SectionPanel>

      <SectionPanel title="Insurance and licences" description="Policies on this project in Insurance, and the licences held for it. The insurance of its vehicles is under Vehicles." href={openTo(insurance.data?.policies, '/insurance/project/all-policies')} section={insurance} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.policies} title="Policies">
              {(figures) =>
                figures.inForce || figures.expired ? (
                  <FigureLines
                    lines={[
                      { label: 'In force', value: count(figures.inForce) },
                      { label: 'Sum insured', value: figures.sumInsured > 0 ? <Amount value={figures.sumInsured} compact /> : 'Not recorded' },
                      { label: 'Premium', value: figures.premium > 0 ? <Amount value={figures.premium} compact /> : 'Not recorded' },
                      figures.expired > 0 && { label: 'Expired', value: count(figures.expired), tone: 'danger' },
                      { label: `Expiring in ${SOON_DAYS} days`, value: count(figures.soon), tone: figures.soon ? 'warning' : undefined },
                      { label: 'Next expiry', value: nextText(figures.next) },
                    ]}
                  />
                ) : (
                  <Nothing>No policy names this project.</Nothing>
                )
              }
            </PartView>
            <PartView part={data.licences} title="Licences">
              {(figures) =>
                figures.inForce || figures.expired ? (
                  <FigureLines
                    lines={[
                      { label: 'In force', value: count(figures.inForce) },
                      { label: 'To renew', value: count(figures.toRenew), tone: figures.expired ? 'danger' : figures.toRenew ? 'warning' : undefined, note: figures.expired ? `${count(figures.expired)} expired` : undefined },
                      { label: 'Next expiry', value: nextText(figures.next) },
                    ]}
                  />
                ) : (
                  <Nothing>No licence is recorded for this project.</Nothing>
                )
              }
            </PartView>
          </>
        )}
      </SectionPanel>

      <SectionPanel title="Vehicles" description="Vehicles assigned to this project in Vehicle Master. Running means Active or Rented there. Sold and scrapped ones are left out. Trips are company-vehicle trips charged to the project this month; km and cost count once a trip is settled." href={openTo(vehicles.data?.vehicles, '/vehicle-management/vehicle-master')} section={vehicles} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.vehicles}>
              {(figures) =>
                figures.total ? (
                  <FigureLines
                    lines={[
                      { label: 'Running', value: count(figures.active), note: `of ${count(figures.total)}` },
                      ...foldLines(figures.types, 3, 'Other types').map((line) => ({ label: line.label, value: <span className="font-normal">{count(line.count)}</span> })),
                      { label: 'Under maintenance', value: count(figures.maintenance), tone: figures.maintenance ? 'warning' : undefined },
                      { label: 'On a trip now', value: count(figures.onTrip) },
                    ]}
                  />
                ) : (
                  <Nothing>No vehicle is assigned to this project.</Nothing>
                )
              }
            </PartView>
            <PartView part={data.papers} title="Papers">
              {(figures) => (
                <FigureLines
                  lines={[
                    figures.insured !== null && { label: 'Insured', value: count(figures.insured) },
                    figures.uninsured !== null && figures.uninsured > 0 && { label: 'Not insured', value: count(figures.uninsured), tone: 'danger' },
                    { label: 'Expired or missing, all papers', value: count(figures.expired + figures.missing), tone: figures.expired + figures.missing ? 'danger' : undefined },
                    { label: `Expiring in ${SOON_DAYS} days`, value: count(figures.soon), tone: figures.soon ? 'warning' : undefined },
                  ]}
                />
              )}
            </PartView>
            <PartView part={data.trips} title="Trips this month">
              {(figures) => (
                <FigureLines
                  lines={[
                    { label: 'Trips', value: count(figures.month), note: figures.now ? `${count(figures.now)} under way` : undefined },
                    { label: 'Km', value: count(Math.round(figures.km)) },
                    { label: 'Cost charged', value: <Amount value={figures.cost} compact /> },
                  ]}
                />
              )}
            </PartView>
          </>
        )}
      </SectionPanel>

      <SectionPanel title="People" description="Employees whose greytHR project value is linked to this project on Employee › Category. People on site are the labour counted in the last daily report." href={openTo(people.data?.staff, '/employee/current')} section={people} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.staff} title="Employees">
              {(figures) =>
                data.match === 'none' ? (
                  <Nothing>
                    No greytHR project value is linked to this project, so its employees cannot be counted. <FixLink href="/employee/category">Link it</FixLink>
                  </Nothing>
                ) : (
                  <>
                    <FigureLines
                      lines={[
                        { label: 'Working', value: count(figures.working) },
                        ...foldLines(figures.departments, 5, 'Other departments').map((line) => ({ label: line.label, value: <span className="font-normal">{count(line.count)}</span> })),
                      ]}
                    />
                    {data.match === 'name' ? (
                      <p className="mt-2 text-xs text-amber-700">
                        Matched by name only. <FixLink href="/employee/category">Link it</FixLink> to be sure.
                      </p>
                    ) : null}
                  </>
                )
              }
            </PartView>
            <PartView part={data.labour} title="On site">
              {(figures) => (figures ? <FigureLines lines={[{ label: 'People on site', value: count(figures.people), note: dayText(figures.date) }]} /> : <Nothing>No daily report has counted people yet.</Nothing>)}
            </PartView>
            <PartView part={data.vacancies} title="Hiring">
              {(figures) => <FigureLines lines={[{ label: 'Positions to fill', value: count(figures.positions), note: figures.requirements ? many(figures.requirements, 'requirement') : undefined }]} />}
            </PartView>
          </>
        )}
      </SectionPanel>

      <SectionPanel title="Purchase orders" description="Orders issued to vendors: the items added up, before discount, charges and GST." href={openTo(orders.data?.orders, pmLink(mappingId, 'purchase-orders'))} section={orders} onRetry={onRetry}>
        {(data) => (
          <PartView part={data.orders}>
            {(figures) =>
              figures.count || figures.drafts ? (
                <FigureLines
                  lines={[
                    { label: 'Ordered', value: <Amount value={figures.value} compact />, note: count(figures.count) },
                    { label: 'Received at site', value: <Amount value={figures.received} compact /> },
                    { label: 'Still to come', value: <Amount value={Math.max(0, figures.value - figures.received)} compact /> },
                    { label: 'Past delivery date', value: count(figures.late), tone: figures.late ? 'warning' : undefined },
                    figures.drafts > 0 && { label: 'Drafts, not issued', value: count(figures.drafts) },
                  ]}
                />
              ) : (
                <Nothing>No purchase order on this project yet.</Nothing>
              )
            }
          </PartView>
        )}
      </SectionPanel>

      <SectionPanel title="Subcontractors" description="Work orders given to subcontractors, and their bills still in approval." href={openTo(orders.data?.workOrders, overview.data ? `/subcontractors-management/${projectSlugCanonical(overview.data.project.name)}` : undefined)} section={orders} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.workOrders}>
              {(figures) =>
                figures.count ? (
                  <FigureLines
                    lines={[
                      { label: 'Work orders', value: <Amount value={figures.value} compact />, note: count(figures.count) },
                      { label: 'Billed by them', value: <Amount value={figures.billed} compact /> },
                      { label: 'Left to bill', value: <Amount value={figures.balance} compact /> },
                    ]}
                  />
                ) : (
                  <Nothing>No work order on this project yet.</Nothing>
                )
              }
            </PartView>
            <PartView part={data.bills} title="Bills in approval">
              {(figures) => <FigureLines lines={[{ label: 'Net payable', value: <Amount value={figures.pendingAmount} compact />, note: many(figures.pending, 'bill') }]} />}
            </PartView>
          </>
        )}
      </SectionPanel>

      <SectionPanel title="Site account" description="The site's own cash: what it received from head office and what it has spent. The money sent is already in Spent above, so this is not added to it." href={openTo(spend.data?.site, '/site-account-statement')} section={spend} onRetry={onRetry}>
        {(data) => (
          <PartView part={data.site}>
            {(figures) =>
              figures ? (
                <FigureLines
                  lines={[
                    { label: 'Received by the site', value: <Amount value={figures.received} compact /> },
                    { label: 'Spent by the site', value: <Amount value={figures.spent} compact /> },
                    { label: 'In hand', value: <Amount value={figures.balance} compact signed />, tone: figures.balance < 0 ? 'danger' : 'good' },
                    { label: 'Last expense', value: dayText(figures.lastSpent) || '—' },
                  ]}
                />
              ) : (
                <Nothing>No site account is set up for this project.</Nothing>
              )
            }
          </PartView>
        )}
      </SectionPanel>

      <SectionPanel title="Risks, quality and safety" description="Open records in Project Controls." href={openTo(overview.data?.controls, pmLink(mappingId, 'controls'))} section={overview} onRetry={onRetry}>
        {(data) => (
          <>
            <PartView part={data.controls}>
              {(figures) =>
                figures.kinds.length || figures.nextMilestone || figures.lateMilestones ? (
                  <FigureLines
                    lines={[
                      ...figures.kinds.map((kind) => ({ label: `${kind.kind}, open`, value: count(kind.open), note: kind.overdue ? `${count(kind.overdue)} overdue` : undefined, tone: kind.overdue ? ('warning' as const) : undefined })),
                      { label: 'Next milestone', value: nextText(figures.nextMilestone) },
                      figures.lateMilestones > 0 && { label: 'Milestones missed', value: count(figures.lateMilestones), tone: 'danger' },
                    ]}
                  />
                ) : (
                  <Nothing>Nothing is recorded in Project Controls.</Nothing>
                )
              }
            </PartView>
          </>
        )}
      </SectionPanel>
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
    contract?.manager ? { label: 'Manager', value: contract.manager } : null,
    contract?.starts ? { label: 'Start', value: dayText(contract.starts) } : null,
    contract?.ends ? { label: 'End', value: dayText(contract.ends), hint: contract.daysLeft === null ? undefined : contract.daysLeft < 0 ? `${many(-contract.daysLeft, 'day')} past` : `${many(contract.daysLeft, 'day')} left` } : null,
  ];
  return facts.filter((fact): fact is HeaderMeta => fact !== null);
}

/** The sections in words, for saying which could not be read. */
const SECTION_TITLE: Record<SectionName, string> = {
  overview: 'Project facts', scopes: 'Work status', billing: 'Billing', spend: 'Spending', orders: 'Orders', guarantees: 'Bank guarantees', insurance: 'Insurance', vehicles: 'Vehicles', people: 'People',
};

const optionsOf = (choices: readonly ProjectChoice[]) => {
  const ended = choices.some((choice) => !choice.active);
  return choices.map((choice) => ({ value: choice.id, label: choice.name, hint: choice.code ?? undefined, group: ended ? (choice.active ? 'Running' : 'Closed or inactive') : undefined }));
};

export default function ProjectDashboard() {
  const router = useRouter();
  const pathname = usePathname() ?? '/project-dashboard';
  const params = useSearchParams();
  const { can } = useAuthorization();
  const opensBills = can('View', 'Bill Tracking.Bills');
  const opensRetention = can('View', 'Bill Tracking.Retention');
  const opens = useMemo<BillPages>(() => ({ bills: opensBills, retention: opensRetention }), [opensBills, opensRetention]);
  const choices = useProjectChoices();
  const last = useSyncExternalStore(never, readLast, () => null);
  const asked = params.get('project');
  const options = useMemo(() => optionsOf(choices.data ?? []), [choices.data]);

  const offered = (id: string | null) => (id ? choices.data?.find((choice) => choice.id === id) ?? null : null);
  const chosen = offered(asked) ?? (asked ? null : offered(last) ?? (choices.data?.length === 1 ? choices.data[0]! : null));
  const { sections, busy, reload } = useProjectSections(chosen?.id ?? null);

  const choose = (id: string | null) => {
    if (!id) return;
    try {
      window.localStorage.setItem(LAST_PROJECT, id);
    } catch {
      // Private browsing: the project is then only in the address.
    }
    router.replace(`${pathname}?project=${encodeURIComponent(id)}`, { scroll: false });
  };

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
            <div className="min-w-0 flex-1 sm:w-72 sm:flex-none">
              <label htmlFor="project-dashboard-project" className="sr-only">
                Project
              </label>
              <SearchSelect id="project-dashboard-project" options={options} value={chosen?.id ?? null} onChange={choose} placeholder={choices.loading ? 'Loading projects…' : 'Choose a project'} emptyText="No project matches." disabled={!options.length} />
            </div>
            {chosen ? (
              <Button type="button" variant="outline" size="icon" onClick={reload} disabled={busy} aria-label="Refresh the figures" title="Refresh the figures">
                <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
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
