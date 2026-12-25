'use client';

/**
 * Cash-Flow Forecast: money going out from today on — open balances plus the cycles masters have
 * still to raise — by week or by month, with what is already past due as its own opening line.
 */

import { useId, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency, isOpenObligation } from '@/lib/recurring-payments';
import { addDaysTo, formatDay, inrShort } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { ReportFrame } from '../report-frame';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpPanel, RpStatStrip, useRpSeries } from '../rp-ui';
import { useObligations, useToday } from '../use-rp-data';
import { ForecastBars } from './charts';
import { itemFromPayment, scopeFromQuery, sumOwed, type DueItem } from './due-items';
import { buildForecast, horizonPeriods, splitForecast, type ForecastHorizon, type ForecastLine } from './forecast';
import { dueItemColumns, itemHref } from './item-columns';
import { EXCEL_MONEY, ReportNote, ReportTable, sheetOf, useReportColumns } from './report-table';
import { ChoiceButtons, DateRangeFields, FilterSwitch, ScopeFilterCard, useScopeFilters } from './scope-filters';
import { usePlannedItems, useWhoHolds, useWorkingDays } from './use-due-data';

const NEXT_DAYS = [7, 15, 30, 60, 90];

const SPLITS = {
  project: { label: 'Project', of: (item: DueItem) => item.projectName || '' },
  category: { label: 'Category', of: (item: DueItem) => item.category },
  vendor: { label: 'Vendor', of: (item: DueItem) => item.vendorName },
  department: { label: 'Department', of: (item: DueItem) => item.department || '' },
} as const;
type Split = keyof typeof SPLITS;
const MAX_SPLIT_ROWS = 15;

interface HorizonState {
  horizon: ForecastHorizon;
  from: string;
  to: string;
}

/** Six months, unless a link names dates or a number of days ahead. */
function openingHorizon(params: URLSearchParams, today: string): HorizonState {
  const from = (params.get('from') || '').trim();
  const to = (params.get('to') || '').trim();
  const days = Math.floor(Number(params.get('days') || 0));
  if (from || to) return { horizon: 'custom', from, to };
  if (days > 0) return { horizon: 'custom', from: '', to: addDaysTo(today, days) };
  return { horizon: '6m', from: '', to: '' };
}

const counted = (count: number) => `${count} payment${count === 1 ? '' : 's'}`;

export default function CashFlowReport({ params }: { params: URLSearchParams }) {
  const { can } = useAuthorization();
  const { today } = useToday();
  const { rows, all, loading, error } = useObligations();
  const { isWorkingDay } = useWorkingDays();
  const who = useWhoHolds();
  const series = useRpSeries();
  const openingId = useId();
  const canOpenMasters = can('View', 'Recurring Payments.Recurring Masters');
  const [state, setState] = useState(() => openingHorizon(params, today));
  const [startScope] = useState(() => scopeFromQuery(params));
  const [withPlanned, setWithPlanned] = useState(() => params.get('planned') !== '0');
  const [split, setSplit] = useState<Split>('project');
  const [lineKey, setLineKey] = useState('');
  /** Typed by the reader and kept on this page only: nothing here is stored. */
  const [openingText, setOpeningText] = useState('');

  const { unit, periods } = useMemo(() => horizonPeriods(state.horizon, today, { from: state.from, to: state.to }), [state, today]);
  const lastDay = periods.length ? periods[periods.length - 1].to : today;
  const nextUpTo = addDaysTo(today, NEXT_DAYS[NEXT_DAYS.length - 1]);
  const planned = usePlannedItems(all, today, lastDay > nextUpTo ? lastDay : nextUpTo, isWorkingDay);

  const raised = useMemo(() => rows.filter(isOpenObligation).map(itemFromPayment), [rows]);
  const choices = useMemo(() => (withPlanned ? [...raised, ...planned.items] : raised), [raised, planned.items, withPlanned]);
  const scope = useScopeFilters(choices, startScope);
  const matching = useMemo(() => choices.filter(scope.matches), [choices, scope.matches]);

  const opening = openingText.trim() === '' || !Number.isFinite(Number(openingText)) ? null : Number(openingText);
  const forecast = useMemo(() => buildForecast(matching, periods, today, opening), [matching, periods, today, opening]);
  const { lines } = forecast;
  const splitRows = useMemo(() => splitForecast(lines, SPLITS[split].of), [lines, split]);
  const splitShown = splitRows.slice(0, MAX_SPLIT_ROWS);
  const splitRest = splitRows.slice(MAX_SPLIT_ROWS);

  const isPast = (item: DueItem) => item.owed > 0 && Boolean(item.dueDate) && (item.dueDate < today || item.status === 'Overdue');
  const past = matching.filter(isPast);
  const graceCount = past.filter((item) => item.status !== 'Overdue').length;
  const within = (days: number) => matching.filter((item) => item.owed > 0 && !isPast(item) && item.dueDate >= today && item.dueDate <= addDaysTo(today, days));
  const undated = matching.filter((item) => !item.dueDate && item.owed > 0);

  const picked = lines.find((line) => line.key === lineKey);
  const groups = useMemo(
    () => (picked ? [picked] : lines).filter((line) => line.items.length > 0).map((line) => ({
      key: line.key,
      label: line.label,
      figure: currency(line.total),
      rows: [...line.items].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.owed - a.owed),
    })),
    [lines, picked],
  );
  const columnSet = useMemo(() => dueItemColumns({ today, who, canOpenMasters }), [today, who, canOpenMasters]);
  const columns = useMemo(
    () => [
      columnSet.payment, columnSet.due, columnSet.vendor, columnSet.category, { ...columnSet.basis, optional: false }, columnSet.raised, columnSet.owed, columnSet.status,
      columnSet.project, columnSet.department, columnSet.branch, columnSet.owner, { ...columnSet.holder, optional: true }, { ...columnSet.step, optional: true },
      columnSet.expected, columnSet.bill, columnSet.paid, columnSet.billNumber, columnSet.requestNo, columnSet.source, columnSet.reference,
    ],
    [columnSet],
  );
  const { shown, picker } = useReportColumns('cash-flow', columns);

  const period = [
    periods.length ? `${formatDay(periods[0].from)} to ${formatDay(lastDay)}` : '',
    ...scope.described,
    withPlanned && !planned.error ? 'With planned cycles' : 'Raised payments only',
    opening !== null ? `Money available ${currency(opening)}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <ReportFrame
      id="cash-flow"
      loading={loading || planned.loading}
      error={error}
      period={period}
      sheets={() => [
        {
          name: unit === 'week' ? 'By week' : 'By month',
          columns: [
            { header: 'Period', key: 'label', width: 34 },
            { header: 'Payments', key: 'count', width: 11 },
            ...(['billed', 'fixed', 'estimated', 'total', 'notRaised', 'cumulative'] as const).map((key) => ({ header: LINE_HEADINGS[key], key, width: 18, numFmt: EXCEL_MONEY })),
            ...(opening === null ? [] : [{ header: 'Money left', key: 'left', width: 18, numFmt: EXCEL_MONEY }]),
          ],
          rows: lines.map(({ label, items, billed, fixed, estimated, total, notRaised, cumulative, left }) => ({ label, count: items.length, billed, fixed, estimated, total, notRaised, cumulative, left })),
        },
        {
          name: `By ${SPLITS[split].label.toLowerCase()}`,
          columns: [
            { header: SPLITS[split].label, key: 'name', width: 34 },
            ...lines.map((line, index) => ({ header: line.short, key: `line${index}`, width: 14, numFmt: EXCEL_MONEY })),
            { header: 'Total', key: 'total', width: 16, numFmt: EXCEL_MONEY },
          ],
          rows: splitRows.map((row) => ({ name: row.name, total: row.total, ...Object.fromEntries(row.amounts.map((amount, index) => [`line${index}`, amount])) })),
        },
        sheetOf('Payments', columns, lines.flatMap((line) => line.items)),
      ]}
    >
      {/* Twelve months side by side need the width of the sheet. */}
      <style>{'@media print { @page { size: A4 landscape; margin: 10mm; } }'}</style>

      <ScopeFilterCard
        scope={scope}
        lead={
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <ChoiceButtons<ForecastHorizon>
              label="How far ahead"
              value={state.horizon}
              choices={[
                { value: '8w', label: '8 weeks' },
                { value: '3m', label: '3 months' },
                { value: '6m', label: '6 months' },
                { value: '12m', label: '12 months' },
                ...(state.horizon === 'custom' ? [{ value: 'custom' as const, label: 'Chosen dates' }] : []),
              ]}
              onChange={(horizon) => {
                setState((current) => (horizon === 'custom' ? { ...current, horizon } : { horizon, from: '', to: '' }));
                setLineKey('');
              }}
            />
            <FilterSwitch label="Planned cycles" checked={withPlanned} disabled={planned.error} onChange={setWithPlanned} />
          </div>
        }
        more={
          <DateRangeFields
            fromLabel="Due from"
            toLabel="Due up to"
            min={today}
            from={state.from}
            to={state.to}
            onChange={(dates) => {
              setState({ ...dates, horizon: dates.from || dates.to ? 'custom' : '6m' });
              setLineKey('');
            }}
          />
        }
        moreCount={state.horizon === 'custom' ? 1 : 0}
        onClear={() => {
          setLineKey('');
          if (state.horizon === 'custom') setState({ horizon: '6m', from: '', to: '' });
        }}
      />

      {planned.error && <ReportNote icon={Info}>The recurring masters could not be read, so cycles not raised yet are missing from this forecast.</ReportNote>}

      <RpStatStrip
        label="Money going out"
        figures={[
          {
            label: 'Past due',
            value: currency(sumOwed(past)),
            note: graceCount ? `${counted(past.length)}, ${graceCount} in grace` : counted(past.length),
            accent: series.orange,
            alert: past.length > 0,
            info: 'Still owed on payments whose due date has gone by. Not part of the “next days” figures.',
          },
          ...NEXT_DAYS.map((days) => {
            const items = within(days);
            return { label: `Next ${days} days`, value: currency(sumOwed(items)), note: counted(items.length), accent: series.blue, info: `Due from today to ${formatDay(addDaysTo(today, days))}, with the filters above${withPlanned ? ' and planned cycles' : ''}. Each figure includes the ones before it.` };
          }),
        ]}
      />

      <RpPanel title={unit === 'week' ? 'To pay, by week' : 'To pay, by month'} info="Open balances at the bill amount, or the expected amount where no bill has come, plus the cycles active masters will raise. Voided payments are left out.">
        <ForecastBars lines={lines} empty="Nothing is due in these dates with these filters." />
      </RpPanel>

      <TableCard
        scroll="natural"
        title={unit === 'week' ? 'Week by week' : 'Month by month'}
        descriptionAs="info"
        description="Bill in hand: the amount is known. Fixed: a fixed amount, no bill yet. Estimated: may change when the bill comes. Press a period to list only its payments below."
        actions={
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor={openingId} className="shrink-0 text-sm">Money available (₹)</label>
            <InfoTip label="About money available">Type what is in the bank now to see when it would run out. It stays on this page only and is not saved.</InfoTip>
            <Input id={openingId} type="number" inputMode="decimal" value={openingText} onChange={(event) => setOpeningText(event.target.value)} className="h-9 w-36 text-right tabular-nums" />
          </div>
        }
        footer={
          opening === null ? undefined : forecast.shortAt ? (
            <p className="flex items-center gap-2 text-sm font-medium text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Money runs short {forecast.shortAt.kind === 'period' ? `in ${forecast.shortAt.label}` : 'on what is already past due'}, by {currency(-(forecast.shortAt.left ?? 0))}.
                {(lines[lines.length - 1]?.left ?? 0) < (forecast.shortAt.left ?? 0) && ` By ${formatDay(lastDay)} the shortfall is ${currency(-(lines[lines.length - 1].left ?? 0))}.`}
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Enough up to {formatDay(lastDay)}, with {currency(opening - forecast.total)} left.
            </p>
          )
        }
      >
        <ForecastTable lines={lines} total={forecast.total} withLeft={opening !== null} picked={lineKey} onPick={(key) => setLineKey((current) => (current === key ? '' : key))} />
      </TableCard>

      <TableCard
        title="Split"
        count={splitRows.length}
        noun="row"
        descriptionAs="info"
        description="Short figures; the full amount is on each cell when pointed at, and in Excel."
        actions={
          <Select value={split} onValueChange={(value) => setSplit(value as Split)}>
            <SelectTrigger aria-label="Split by" className="w-44 text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SPLITS) as Split[]).map((key) => (
                <SelectItem key={key} value={key}>By {SPLITS[key].label.toLowerCase()}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      >
        <Table className="print:text-[9px]">
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>{SPLITS[split].label}</TableHead>
              {lines.map((line) => <TableHead key={line.key} className="text-right" title={line.label}>{line.short}</TableHead>)}
              <TableHead className={RP_PIN_END_HEAD}>Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {splitShown.map((row) => (
              <TableRow key={row.name}>
                <TableCell className={RP_PIN_START}><span className="block max-w-[12rem] truncate font-medium print:max-w-none print:whitespace-normal" title={row.name}>{row.name}</span></TableCell>
                {row.amounts.map((amount, index) => <SplitCell key={lines[index].key} amount={amount} />)}
                <TableCell className={cn(RP_PIN_END, 'font-semibold')} title={currency(row.total)}>{inrShort(row.total)}</TableCell>
              </TableRow>
            ))}
            {splitRest.length > 0 && (
              <TableRow>
                <TableCell className={RP_PIN_START}>{splitRest.length} more</TableCell>
                {lines.map((line, index) => <SplitCell key={line.key} amount={splitRest.reduce((sum, row) => sum + row.amounts[index], 0)} />)}
                <TableCell className={cn(RP_PIN_END, 'font-semibold')}>{inrShort(splitRest.reduce((sum, row) => sum + row.total, 0))}</TableCell>
              </TableRow>
            )}
            {!splitRows.length && <TableEmpty colSpan={lines.length + 2}>Nothing is due in these dates with these filters.</TableEmpty>}
          </TableBody>
          {splitRows.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell className="bg-slate-50 sm:sticky sm:left-0">Total</TableCell>
                {lines.map((line) => <SplitCell key={line.key} amount={line.total} />)}
                <TableCell className="sticky right-0 bg-slate-50 text-right" title={currency(forecast.total)}>{inrShort(forecast.total)}</TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      <ReportTable
        title={picked ? `Payments, ${picked.label}` : 'Payments in this forecast'}
        groups={groups}
        columns={shown}
        rowKey={(item) => item.id}
        rowHref={(item) => itemHref(item, canOpenMasters)}
        actions={
          <>
            {picked && <Button type="button" variant="ghost" size="sm" onClick={() => setLineKey('')}>Show every period</Button>}
            {picker}
          </>
        }
        resetKey={JSON.stringify([state, withPlanned, lineKey, scope.filters])}
        empty="Nothing is due in these dates with these filters."
        notes={undated.length ? <ReportNote icon={Info}>{counted(undated.length)} with no due date, {currency(sumOwed(undated))}, cannot be placed in the forecast and {undated.length === 1 ? 'is' : 'are'} left out.</ReportNote> : undefined}
      />
    </ReportFrame>
  );
}

const LINE_HEADINGS = {
  billed: 'Bill in hand',
  fixed: 'Fixed amount',
  estimated: 'Estimated',
  total: 'To pay',
  notRaised: 'Of it, not raised',
  cumulative: 'Running total',
} as const;

function SplitCell({ amount }: { amount: number }) {
  return <TableCell className="whitespace-nowrap text-right" title={amount ? currency(amount) : undefined}>{amount ? inrShort(amount) : '—'}</TableCell>;
}

function ForecastTable({ lines, total, withLeft, picked, onPick }: { lines: ForecastLine[]; total: number; withLeft: boolean; picked: string; onPick: (key: string) => void }) {
  const sum = (key: 'billed' | 'fixed' | 'estimated' | 'notRaised') => lines.reduce((value, line) => value + line[key], 0);
  const money = (value: number) => (value ? currency(value) : '—');
  const headings = ['Payments', LINE_HEADINGS.billed, LINE_HEADINGS.fixed, LINE_HEADINGS.estimated, LINE_HEADINGS.total, LINE_HEADINGS.notRaised, LINE_HEADINGS.cumulative, ...(withLeft ? ['Money left'] : [])];
  const cells = (values: string[]) => values.map((value, index) => <TableCell key={headings[index]} className={cn('whitespace-nowrap text-right', index === 4 && 'font-semibold')}>{value}</TableCell>);
  return (
    <Table className="print:text-[10px]">
      <TableHeader>
        <TableRow>
          <TableHead className={RP_PIN_START_HEAD}>Period</TableHead>
          {headings.map((heading) => <TableHead key={heading} className="text-right">{heading}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={line.key} data-state={picked === line.key ? 'selected' : undefined}>
            <TableCell className={cn(RP_PIN_START, 'whitespace-nowrap')}>
              <button type="button" aria-pressed={picked === line.key} disabled={!line.items.length} onClick={() => onPick(line.key)} className="inline-flex items-center gap-1.5 rounded text-left font-medium underline-offset-4 outline-none enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                {line.kind === 'overdue' && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />}
                {line.label}
              </button>
            </TableCell>
            {cells([String(line.items.length), money(line.billed), money(line.fixed), money(line.estimated), money(line.total), money(line.notRaised), currency(line.cumulative)])}
            {withLeft && (
              <TableCell className={cn('whitespace-nowrap text-right font-medium', (line.left ?? 0) < 0 && 'text-rose-700')}>
                {(line.left ?? 0) < 0 ? `Short by ${currency(-(line.left ?? 0))}` : currency(line.left ?? 0)}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell className="bg-slate-50 sm:sticky sm:left-0">Total</TableCell>
          {cells([String(lines.reduce((count, line) => count + line.items.length, 0)), money(sum('billed')), money(sum('fixed')), money(sum('estimated')), currency(total), money(sum('notRaised')), ''])}
          {withLeft && <TableCell />}
        </TableRow>
      </TableFooter>
    </Table>
  );
}
