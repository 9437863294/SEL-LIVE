'use client';

/**
 * Upcoming Payments: what is open and not yet overdue, week by week, looking ahead — with the cycles
 * masters have still to raise, marked as planned. Opened from the reports page and the sidebar.
 */

import { useMemo, useState } from 'react';
import { CalendarClock, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency, isOpenObligation } from '@/lib/recurring-payments';
import { addDaysTo, formatDay } from '@/lib/recurring-payments-analytics';
import { ReportFrame } from '../report-frame';
import { RpStatStrip, useRpSeries } from '../rp-ui';
import { useObligations, useToday } from '../use-rp-data';
import { formatSpan, itemFromPayment, scopeFromQuery, sumOwed, weekStartOf, type DueItem } from './due-items';
import { dueItemColumns, itemHref } from './item-columns';
import { ReportNote, ReportTable, sheetOf, useReportColumns, type RowGroup } from './report-table';
import { ChoiceButtons, DateRangeFields, FilterSwitch, ScopeFilterCard, useScopeFilters } from './scope-filters';
import { usePlannedItems, useWhoHolds, useWorkingDays } from './use-due-data';

const QUICK_DAYS = ['7', '15', '30', '60', '90'] as const;
type Ahead = (typeof QUICK_DAYS)[number] | 'all' | 'custom';

/** With no end date there is no end to a schedule either, so planned cycles stop here. */
const OPEN_ENDED_PLANNED_DAYS = 90;

interface RangeState {
  ahead: Ahead;
  from: string;
  to: string;
  /** Payments past their due date but inside the grace period. */
  withGrace: boolean;
  withPlanned: boolean;
}

/**
 * How the page opens. From the sidebar: the next 30 days, everything on. From a link, exactly the
 * rows the link counted: `?days=7` is the today → today + 7 window the dashboard's tile means, and a
 * tile counts raised payments, so planned cycles stay off unless the link says `planned=1`.
 */
function openingRange(params: URLSearchParams, today: string): RangeState {
  const days = Math.floor(Number(params.get('days') || 0));
  const from = (params.get('from') || '').trim();
  const to = (params.get('to') || '').trim();
  const isDated = days > 0 || Boolean(from || to);
  const isLinked = isDated || [...params.keys()].some((key) => key !== 'planned');
  const withPlanned = params.get('planned') === '1' || (!isLinked && params.get('planned') !== '0');
  if (from || to) return { ahead: 'custom', from, to: to || (days > 0 ? addDaysTo(today, days) : ''), withGrace: false, withPlanned };
  if (days > 0) {
    const quick = QUICK_DAYS.find((entry) => Number(entry) === days);
    return quick
      ? { ahead: quick, from: '', to: '', withGrace: false, withPlanned }
      : { ahead: 'custom', from: today, to: addDaysTo(today, days), withGrace: false, withPlanned };
  }
  return { ahead: isLinked ? 'all' : '30', from: '', to: '', withGrace: true, withPlanned };
}

export default function UpcomingReport({ params }: { params: URLSearchParams }) {
  const { can } = useAuthorization();
  const { today } = useToday();
  const { rows, all, loading, error } = useObligations();
  const { isWorkingDay } = useWorkingDays();
  const who = useWhoHolds();
  const series = useRpSeries();
  const canOpenMasters = can('View', 'Recurring Payments.Recurring Masters');
  const [range, setRange] = useState(() => openingRange(params, today));
  const [startScope] = useState(() => scopeFromQuery(params));

  const from = range.ahead === 'custom' && range.from ? range.from : today;
  const to = range.ahead === 'all' ? '' : range.ahead === 'custom' ? range.to : addDaysTo(today, Number(range.ahead));
  const plannedFrom = from > today ? from : today;
  const plannedTo = to || addDaysTo(today, OPEN_ENDED_PLANNED_DAYS);
  const planned = usePlannedItems(all, plannedFrom, plannedTo, isWorkingDay);

  // Upcoming is everything open that isn't Overdue yet. Cutting at the due date instead dropped
  // payments that were past due but inside their grace period from both this report and the Overdue
  // one, which only starts once grace runs out.
  const raised = useMemo(() => rows.filter((row) => isOpenObligation(row) && row.status !== 'Overdue').map(itemFromPayment), [rows]);
  const choices = useMemo(() => [...raised, ...planned.items], [raised, planned.items]);
  const scope = useScopeFilters(choices, startScope);

  const { items, graceLeftOut, undated } = useMemo(() => {
    const matching = raised.filter(scope.matches);
    const isGrace = (item: DueItem) => item.dueDate < today;
    const inRange = matching.filter((item) => {
      if (!item.dueDate) return range.ahead === 'all';
      if (to && item.dueDate > to) return false;
      // Dates typed by hand are taken at their word; the quick ranges start today, and what is
      // still in grace is a choice of its own.
      if (range.ahead === 'custom' && range.from) return item.dueDate >= range.from;
      return !isGrace(item) || range.withGrace;
    });
    const ahead = range.withPlanned ? planned.items.filter(scope.matches) : [];
    return {
      items: [...inRange, ...ahead].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title)),
      graceLeftOut: matching.filter((item) => item.dueDate && isGrace(item) && !inRange.includes(item)),
      undated: matching.filter((item) => !item.dueDate && !inRange.includes(item)),
    };
  }, [raised, planned.items, scope.matches, range, to, today]);

  const groups = useMemo<RowGroup<DueItem>[]>(() => {
    const thisWeek = weekStartOf(today);
    const byKey = new Map<string, DueItem[]>();
    for (const item of items) {
      const key = !item.dueDate ? 'none' : item.dueDate < today ? 'grace' : weekStartOf(item.dueDate);
      byKey.set(key, [...(byKey.get(key) ?? []), item]);
    }
    const order = (key: string) => (key === 'grace' ? '0' : key === 'none' ? '9' : `1${key}`);
    return [...byKey]
      .sort(([a], [b]) => order(a).localeCompare(order(b)))
      .map(([key, list]) => {
        const saturday = key === 'grace' || key === 'none' ? '' : addDaysTo(key, 6);
        const label =
          key === 'grace' ? 'Past due, still in grace'
          : key === 'none' ? 'No due date'
          : key === thisWeek ? `This week, to ${formatSpan(saturday, saturday)}`
          : key === addDaysTo(thisWeek, 7) ? `Next week, ${formatSpan(key, saturday)}`
          : formatSpan(key, saturday);
        return { key, label, figure: currency(sumOwed(list)), rows: list };
      });
  }, [items, today]);

  const columnSet = useMemo(() => dueItemColumns({ today, who, canOpenMasters }), [today, who, canOpenMasters]);
  const columns = useMemo(
    () => [
      columnSet.payment, columnSet.due, columnSet.left, columnSet.vendor, columnSet.holder, columnSet.owed, columnSet.status,
      columnSet.category, columnSet.project, columnSet.department, columnSet.branch, columnSet.owner, { ...columnSet.step, optional: true },
      columnSet.basis, columnSet.expected, columnSet.bill, columnSet.paid, columnSet.billNumber, columnSet.requestNo, columnSet.source, columnSet.reference,
    ],
    [columnSet],
  );
  const { shown, picker } = useReportColumns('upcoming', columns);

  const isPart = (test: (item: DueItem) => boolean) => items.filter(test);
  const counted = (list: DueItem[], noun = 'payment') => `${list.length} ${noun}${list.length === 1 ? '' : 's'}`;
  const billed = isPart((item) => !item.planned && item.basis === 'Billed');
  const awaited = isPart((item) => !item.planned && item.basis !== 'Billed');
  const plannedShown = isPart((item) => item.planned);
  const grace = isPart((item) => Boolean(item.dueDate) && item.dueDate < today);

  const rangeLabel = to ? `${formatDay(from)} to ${formatDay(to)}` : range.from && range.ahead === 'custom' ? `From ${formatDay(range.from)}` : 'All open payments';
  const period = [rangeLabel, ...scope.described, range.withPlanned ? 'With planned cycles' : ''].filter(Boolean).join(' · ');

  return (
    <ReportFrame
      id="upcoming"
      loading={loading || planned.loading}
      error={error}
      period={period}
      sheets={() => [
        sheetOf('Upcoming payments', columns, groups.flatMap((group) => group.rows), [
          { header: 'Week', key: '__week', width: 26, value: (item) => groups.find((group) => group.rows.includes(item))?.label ?? '' },
        ]),
      ]}
    >
      <ScopeFilterCard
        scope={scope}
        lead={
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <ChoiceButtons<Ahead>
              label="How far ahead"
              value={range.ahead}
              choices={[
                ...QUICK_DAYS.map((days) => ({ value: days, label: `${days} days` })),
                { value: 'all' as const, label: 'All open' },
                ...(range.ahead === 'custom' ? [{ value: 'custom' as const, label: 'Chosen dates' }] : []),
              ]}
              onChange={(ahead) => setRange((current) => ({ ...current, ahead, ...(ahead === 'custom' ? {} : { from: '', to: '' }) }))}
            />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {range.ahead !== 'custom' && <FilterSwitch label="In grace" checked={range.withGrace} onChange={(withGrace) => setRange((current) => ({ ...current, withGrace }))} />}
              <FilterSwitch label="Planned" checked={range.withPlanned} disabled={planned.error} onChange={(withPlanned) => setRange((current) => ({ ...current, withPlanned }))} />
            </div>
          </div>
        }
        more={
          <DateRangeFields
            fromLabel="Due from"
            toLabel="Due up to"
            from={range.ahead === 'custom' ? range.from : ''}
            to={range.ahead === 'custom' ? range.to : ''}
            onChange={(dates) => setRange((current) => ({ ...current, ...dates, ahead: dates.from || dates.to ? 'custom' : '30' }))}
          />
        }
        moreCount={range.ahead === 'custom' ? 1 : 0}
        onClear={() => setRange((current) => (current.ahead === 'custom' ? { ...current, ahead: '30', from: '', to: '' } : current))}
      />

      {planned.error && <ReportNote icon={Info}>The recurring masters could not be read, so planned cycles are missing here.</ReportNote>}

      <RpStatStrip
        label="Upcoming payments"
        figures={[
          { label: 'To pay', value: currency(sumOwed(items)), note: counted(items), accent: series.blue, info: 'What is still owed on every payment listed below, planned cycles included when they are switched on.' },
          { label: 'Bill in hand', value: currency(sumOwed(billed)), note: counted(billed), accent: series.aqua, info: 'Payments whose bill has been received, less anything already paid.' },
          { label: 'Bill awaited', value: currency(sumOwed(awaited)), note: counted(awaited), accent: series.orange, info: 'Raised, but no bill entered yet. Counted at the expected amount.' },
          { label: 'Planned', value: range.withPlanned && !planned.error ? currency(sumOwed(plannedShown)) : 'Not shown', note: range.withPlanned && !planned.error ? counted(plannedShown, 'cycle') : undefined, accent: series.muted, info: `Cycles that active masters will raise but have not yet, at the master's amount.${to ? '' : ` Counted up to ${formatDay(plannedTo)}.`}` },
          { label: 'In grace', value: currency(sumOwed(grace)), note: counted(grace), accent: series.orange, info: 'Part of the total: past the due date, but not overdue until the grace period ends.' },
        ]}
      />

      <ReportTable
        title="By week"
        info="Weeks run Sunday to Saturday. A payment past its due date stays here until its grace period ends; then it moves to Overdue."
        groups={groups}
        columns={shown}
        rowKey={(item) => item.id}
        rowHref={(item) => itemHref(item, canOpenMasters)}
        actions={picker}
        resetKey={JSON.stringify([range, scope.filters])}
        empty={raised.length ? 'Nothing is due in these dates with these filters.' : 'There are no open payments ahead.'}
        notes={
          graceLeftOut.length || undated.length ? (
            <>
              {graceLeftOut.length > 0 && (
                <ReportNote
                  icon={CalendarClock}
                  action={range.ahead !== 'custom' && <Button type="button" variant="link" size="sm" className="h-auto p-0 print:hidden" onClick={() => setRange((current) => ({ ...current, withGrace: true }))}>Show them</Button>}
                >
                  {counted(graceLeftOut)} past due but still in grace, {currency(sumOwed(graceLeftOut))}, not in this list.
                </ReportNote>
              )}
              {undated.length > 0 && <ReportNote icon={Info}>{counted(undated)} with no due date, {currency(sumOwed(undated))}, not in this list. “All open” shows them.</ReportNote>}
            </>
          ) : undefined
        }
      />
    </ReportFrame>
  );
}
