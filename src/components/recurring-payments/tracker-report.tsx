'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, FoldVertical, UnfoldVertical } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, type MonthColumn } from '@/lib/recurring-payments-analytics';
import {
  NOT_RECORDED, TRACKER_STATE_TEXT, buildTracker, groupTrackerRows, trackerTotals, type ScopeRecord, type TrackerGroup, type TrackerRow, type TrackerTotals,
} from '@/lib/recurring-payments-budgets';
import type { ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { ALL, ChoiceSelect, LandscapePrint, ViewSwitch, YearSelect, choicesOf } from './matrix/controls';
import { useCycleOptions, useOwnerLabel, useScopeNames, useYearOptions } from './matrix/hooks';
import { FIGURE_TEXT, InRupees, MONTH_TABLE, PRINT_ONCE_FOOTER, ShortAmount, monthSheetColumns, monthSheetRow } from './matrix/month-table';
import { TrackerCellPopover, TrackerLegend, TrackerMonthCell, TrackerMonthList, whereNow, type OpenCell, type StepOf } from './matrix/tracker-cells';
import { ReportFrame } from './report-frame';
import { RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpMoreFilters, RpStatStrip } from './rp-ui';
import { useWhoHolds } from './route-reports/use-due-data';
import { useMasters, useObligations, useToday } from './use-rp-data';

type GroupBy = 'category' | 'project';

const NO_FILTERS = { search: '', project: ALL, department: ALL, category: ALL, owner: ALL, problems: false };
const plural = (count: number, noun: string) => `${count.toLocaleString('en-IN')} ${noun}${count === 1 ? '' : 's'}`;

export default function TrackerReport() {
  const obligations = useObligations();
  const masters = useMasters();
  const { today } = useToday();
  const { projectOf, departmentOf } = useScopeNames();
  const cycleOptions = useCycleOptions();
  const { stepOf } = useWhoHolds();
  const [year, setYear] = useState(() => financialYearOf(today));
  const [groupBy, setGroupBy] = useState<GroupBy>('category');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<OpenCell | null>(null);
  const [cellOpen, setCellOpen] = useState(false);
  const set = (patch: Partial<typeof NO_FILTERS>) => setFilters((current) => ({ ...current, ...patch }));

  const years = useYearOptions(obligations.rows, today, true);
  const months = useMemo(() => financialYearMonths(year), [year]);
  const thisMonth = today.slice(0, 7);

  const ownerNames = useMemo(() => new Map(masters.rows.flatMap((master) => (master.assignedTo && master.assignedToName ? [[master.assignedTo, master.assignedToName] as const] : []))), [masters.rows]);
  const ownerLabel = useOwnerLabel(ownerNames);
  const choices = useMemo(() => {
    const records: ScopeRecord[] = [...masters.rows, ...obligations.rows];
    const owners = [...new Set(records.map((record) => record.assignedTo || '').filter(Boolean))];
    return {
      projects: choicesOf(records.map(projectOf)),
      departments: choicesOf(records.map(departmentOf)),
      categories: choicesOf(records.map((record) => record.category)),
      owners: owners.map((id) => ({ value: id, label: ownerLabel(id) })).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [masters.rows, obligations.rows, projectOf, departmentOf, ownerLabel]);

  const rows = useMemo(() => {
    const text = filters.search.trim().toLowerCase();
    return buildTracker({
      masters: masters.rows,
      payments: obligations.rows,
      allPayments: obligations.all,
      financialYear: year,
      today,
      options: cycleOptions,
      accept: (record) =>
        (filters.project === ALL || projectOf(record) === filters.project) &&
        (filters.department === ALL || departmentOf(record) === filters.department) &&
        (filters.category === ALL || (record.category || '').trim() === filters.category) &&
        (filters.owner === ALL || record.assignedTo === filters.owner),
    }).filter((row) => (!filters.problems || row.problem) && (!text || `${row.title} ${row.vendorName || ''} ${row.category || ''}`.toLowerCase().includes(text)));
  }, [masters.rows, obligations.rows, obligations.all, year, today, cycleOptions, filters, projectOf, departmentOf]);

  const groups = useMemo(() => groupTrackerRows(rows, (row) => (groupBy === 'project' ? projectOf(row) : row.category)), [rows, groupBy, projectOf]);
  const totals = useMemo(() => trackerTotals(rows), [rows]);

  const openCell = useCallback((cell: OpenCell) => {
    setOpened(cell);
    setCellOpen(true);
  }, []);
  const toggle = (name: string) => setClosed((current) => {
    const next = new Set(current);
    if (!next.delete(name)) next.add(name);
    return next;
  });
  const allClosed = groups.length > 0 && groups.every((group) => closed.has(group.name));

  const moreCount = [filters.department, filters.category, filters.owner].filter((value) => value !== ALL).length;
  const activeCount = moreCount + Number(filters.project !== ALL) + Number(filters.problems);
  const scope = [
    `FY ${year}`,
    filters.project !== ALL && filters.project,
    filters.department !== ALL && filters.department,
    filters.category !== ALL && filters.category,
    filters.owner !== ALL && ownerLabel(filters.owner),
    filters.problems && 'Only overdue or missing',
    filters.search.trim() && `“${filters.search.trim()}”`,
  ].filter(Boolean).join(' · ');

  const sheets = () => trackerSheets({ rows, groups, totals, months, groupBy, projectOf, ownerLabel, stepOf });
  const failed = obligations.error || masters.error;

  return (
    <ReportFrame id="tracker" loading={obligations.loading || masters.loading} error={failed} sheets={failed ? undefined : sheets} period={scope}>
      <LandscapePrint />
      <FilterBar
        className="print:hidden"
        search={{ value: filters.search, onChange: (search) => set({ search }), placeholder: 'Search master or vendor', className: 'sm:w-56' }}
        activeCount={activeCount}
        onClear={() => setFilters(NO_FILTERS)}
      >
        <YearSelect value={year} onChange={setYear} years={years} />
        <ChoiceSelect label="Project" value={filters.project} onChange={(project) => set({ project })} choices={choices.projects} allLabel="All projects" className="sm:max-w-52" />
        <Button type="button" variant={filters.problems ? 'default' : 'outline'} aria-pressed={filters.problems} onClick={() => set({ problems: !filters.problems })} className="gap-1.5">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Only problems
        </Button>
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Department" htmlFor="tracker-department">
            <ChoiceSelect id="tracker-department" label="Department" value={filters.department} onChange={(department) => set({ department })} choices={choices.departments} allLabel="All departments" />
          </RpFilterField>
          <RpFilterField label="Category" htmlFor="tracker-category">
            <ChoiceSelect id="tracker-category" label="Category" value={filters.category} onChange={(category) => set({ category })} choices={choices.categories} allLabel="All categories" />
          </RpFilterField>
          <RpFilterField label="Owner" htmlFor="tracker-owner">
            <ChoiceSelect id="tracker-owner" label="Owner" value={filters.owner} onChange={(owner) => set({ owner })} choices={choices.owners} allLabel="All owners" />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      {/* With a read refused, every cycle would look missing: say nothing rather than that. */}
      {!failed && (
        <>
          <RpStatStrip
            label={`Payments due in FY ${year}`}
            figures={[
              { label: 'Paid', value: currency(totals.paid.amount), note: `${plural(totals.paid.count, 'payment')} paid in full`, accent: '#1baf7a', info: 'Money paid out on payments due in this year, part payments included. Tax deducted (TDS) is not in it.' },
              { label: 'Still to pay', value: currency(totals.toPay.amount), note: plural(totals.toPay.count, 'payment'), accent: '#2a78d6', info: 'What is still owed on payments already raised, the overdue ones included. The bill once received, the expected amount before.' },
              { label: 'Overdue', value: currency(totals.overdue.amount), note: plural(totals.overdue.count, 'payment'), accent: '#e11d48', alert: totals.overdue.count > 0, info: 'The part of “Still to pay” whose due date and days of grace have passed.' },
              { label: 'Missing', value: currency(totals.states.missing.amount), note: plural(totals.states.missing.count, 'cycle'), accent: '#eb6834', alert: totals.states.missing.count > 0, info: 'Cycles that should have been raised by now and have no payment, at the master’s amount. Cycles due before the master was entered here are left out.' },
              { label: 'Planned', value: currency(totals.states.planned.amount), note: plural(totals.states.planned.count, 'cycle'), accent: '#94a3b8', info: 'Cycles still to be raised this year, at the master’s amount.' },
            ]}
          />
          <TrackerLegend totals={totals} />
          <TableCard
            title={`Payments by month, FY ${year}`}
            count={rows.length}
            noun="row"
            descriptionAs="info"
            description="Each payment sits in the month of its due date: a bill for November that is due on 5 December is under December. The amount is the bill once received and the expected amount before, in rupees; L is lakh, Cr is crore. “Waiting” is waiting for the bill; “Ongoing” is in progress: at a step of the bill, to be sent, with Expenses, in Daily Requisition or awaiting payment. A month with several cycles shows how many, and the state that needs attention most. Press a month to open what is behind it."
            actions={
              <>
                <ViewSwitch label="Group rows by" value={groupBy} onChange={(next) => { setGroupBy(next); setClosed(new Set()); }} options={[{ value: 'category', label: 'By category' }, { value: 'project', label: 'By project' }]} />
                <Button type="button" variant="outline" size="sm" onClick={() => setClosed(allClosed ? new Set() : new Set(groups.map((group) => group.name)))} disabled={!groups.length}>
                  {allClosed ? <UnfoldVertical className="mr-1.5 h-4 w-4" aria-hidden="true" /> : <FoldVertical className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                  {allClosed ? 'Open all' : 'Close all'}
                </Button>
              </>
            }
          >
            <TrackerTable groups={groups} totals={totals} months={months} thisMonth={thisMonth} closed={closed} stepOf={stepOf} onToggle={toggle} onOpen={openCell} filtered={activeCount > 0 || Boolean(filters.search)} />
            {/* Keyed by the year, so another year opens on its own month. */}
            <PhoneTracker key={year} groups={groups} totals={totals} months={months} thisMonth={thisMonth} />
          </TableCard>
        </>
      )}
      {opened && <TrackerCellPopover opened={opened} stepOf={stepOf} open={cellOpen} onClose={() => setCellOpen(false)} />}
    </ReportFrame>
  );
}

function TrackerTable({ groups, totals, months, thisMonth, closed, stepOf, onToggle, onOpen, filtered }: {
  groups: readonly TrackerGroup[];
  totals: TrackerTotals;
  months: readonly MonthColumn[];
  thisMonth: string;
  closed: ReadonlySet<string>;
  stepOf: StepOf;
  onToggle: (group: string) => void;
  onOpen: (cell: OpenCell) => void;
  filtered: boolean;
}) {
  return (
    // The card is the one scroller; a wrapper scrolling inside it would capture the pinned rows.
    <Table className={MONTH_TABLE} containerClassName="hidden overflow-visible sm:block print:block">
      <colgroup>
        <col className="w-[17%]" />
        {months.map((month) => <col key={month.key} />)}
        <col className="w-[7%]" />
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead className={cn('px-3', RP_PIN_START_HEAD)}>Master<InRupees /></TableHead>
          {months.map((month) => (
            <TableHead key={month.key} className="px-1 text-center" aria-current={month.key === thisMonth ? 'date' : undefined}>
              <span className={cn(month.key === thisMonth && 'rounded bg-foreground px-1.5 py-0.5 text-background')}>{month.label}</span>
            </TableHead>
          ))}
          <TableHead className="px-1.5 text-right">Total</TableHead>
        </TableRow>
      </TableHeader>
      {groups.map((group) => {
        const isClosed = closed.has(group.name);
        return (
          <TableBody key={group.name}>
            <TableRow className="bg-muted hover:bg-muted">
              <TableCell className={cn('px-2 py-1', RP_PIN_START, 'bg-muted')}>
                <button type="button" aria-expanded={!isClosed} onClick={() => onToggle(group.name)} title={group.name} className="flex w-full min-w-0 items-center gap-1 rounded text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {isClosed ? <ChevronRight className="h-3.5 w-3.5 shrink-0 print:hidden" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 print:hidden" aria-hidden="true" />}
                  <span className="min-w-0 truncate">{group.name}</span>
                  <span className="shrink-0 font-normal text-muted-foreground">({group.rows.length})</span>
                </button>
              </TableCell>
              {months.map((month) => (
                <TableCell key={month.key} className={cn('px-1 py-1 text-right text-muted-foreground', FIGURE_TEXT)}>
                  {group.totals.months[month.key] ? <ShortAmount value={group.totals.months[month.key]} /> : null}
                </TableCell>
              ))}
              <TableCell className={cn('px-1.5 py-1 text-right font-semibold', FIGURE_TEXT)}><ShortAmount value={group.totals.total} /></TableCell>
            </TableRow>
            {!isClosed && group.rows.map((row) => <TrackerTableRow key={row.id} row={row} months={months} stepOf={stepOf} onOpen={onOpen} />)}
          </TableBody>
        );
      })}
      {!groups.length && (
        <TableBody>
          <TableEmpty colSpan={months.length + 2}>{filtered ? 'Nothing matches the filters.' : 'No payments or masters fall in this year.'}</TableEmpty>
        </TableBody>
      )}
      {groups.length > 0 && (
        <TableFooter className={cn('sticky bottom-0 z-[11]', PRINT_ONCE_FOOTER)}>
          <TableRow>
            <TableCell className={cn('px-3', RP_PIN_START, 'bg-muted')}>Total</TableCell>
            {months.map((month) => (
              <TableCell key={month.key} className={cn('bg-muted px-1 text-right', FIGURE_TEXT)}><ShortAmount value={totals.months[month.key] || 0} /></TableCell>
            ))}
            <TableCell className={cn('bg-muted px-1.5 text-right', FIGURE_TEXT)}><ShortAmount value={totals.total} /></TableCell>
          </TableRow>
        </TableFooter>
      )}
    </Table>
  );
}

function TrackerTableRow({ row, months, stepOf, onOpen }: { row: TrackerRow; months: readonly MonthColumn[]; stepOf: StepOf; onOpen: (cell: OpenCell) => void }) {
  const about = [row.title, row.vendorName, row.frequency].filter(Boolean).join(' · ');
  return (
    <TableRow className="break-inside-avoid">
      <TableCell className={cn('truncate px-3 py-1 font-medium', RP_PIN_START)} title={about}>
        {/* No frequency: the master has been deleted, and only its payments are left to open. */}
        {row.masterId && row.frequency ? <Link prefetch={false} className="hover:underline" href={`/recurring-payments/masters/${row.masterId}`}>{row.title}</Link> : row.title}
      </TableCell>
      {months.map((month) => (
        <TableCell key={month.key} className="p-0.5">
          {row.cells[month.key] && <TrackerMonthCell row={row} cell={row.cells[month.key]} monthLabel={month.label} stepOf={stepOf} onOpen={onOpen} />}
        </TableCell>
      ))}
      <TableCell className={cn('px-1.5 py-1 text-right font-semibold', FIGURE_TEXT)}><ShortAmount value={row.total} /></TableCell>
    </TableRow>
  );
}

function PhoneTracker({ groups, totals, months, thisMonth }: { groups: readonly TrackerGroup[]; totals: TrackerTotals; months: readonly MonthColumn[]; thisMonth: string }) {
  const [index, setIndex] = useState(() => Math.max(0, months.findIndex((month) => month.key === thisMonth)));
  const month = months[index];
  const withPayments = groups.filter((group) => group.rows.some((row) => row.cells[month.key]));
  return (
    <div className="sm:hidden print:hidden">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <Button type="button" variant="outline" size="icon" aria-label="Previous month" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-center" aria-live="polite">
          <span className="block text-sm font-semibold">{month.label}{month.key === thisMonth ? ' (this month)' : ''}</span>
          <span className="block text-xs tabular-nums text-muted-foreground">{currency(totals.months[month.key] || 0)}</span>
        </span>
        <Button type="button" variant="outline" size="icon" aria-label="Next month" disabled={index === months.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      {withPayments.map((group) => (
        <section key={group.name} aria-label={group.name}>
          <h3 className="flex items-center justify-between gap-3 border-b bg-muted px-4 py-1.5 text-xs font-semibold">
            <span className="min-w-0 truncate">{group.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{currency(group.totals.months[month.key] || 0)}</span>
          </h3>
          <TrackerMonthList rows={group.rows} month={month.key} />
        </section>
      ))}
      {!withPayments.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing is due in {month.label}.</p>}
    </div>
  );
}

function trackerSheets({ rows, groups, totals, months, groupBy, projectOf, ownerLabel, stepOf }: {
  rows: readonly TrackerRow[];
  groups: readonly TrackerGroup[];
  totals: TrackerTotals;
  months: readonly MonthColumn[];
  groupBy: GroupBy;
  projectOf: (record: ScopeRecord | TrackerRow) => string;
  ownerLabel: (id?: string) => string;
  stepOf: StepOf;
}): ExcelSheet[] {
  const ordered = groups.flatMap((group) => group.rows.map((row) => ({ group: group.name, row })));
  const about = [
    { header: groupBy === 'project' ? 'Project' : 'Category', key: 'group', width: 24 },
    { header: 'Vendor', key: 'vendor', width: 24 },
    { header: 'Frequency', key: 'frequency', width: 13 },
    { header: 'Owner', key: 'owner', width: 26 },
  ];
  const aboutRow = (group: string, row: TrackerRow) => ({ group, vendor: row.vendorName || NOT_RECORDED, frequency: row.frequency || (row.manual ? 'Manual' : NOT_RECORDED), owner: ownerLabel(row.assignedTo) || NOT_RECORDED });
  const stateText = (row: TrackerRow, month: string) => {
    const cell = row.cells[month];
    if (!cell) return '';
    return cell.items.length > 1 ? cell.items.map((item) => TRACKER_STATE_TEXT[item.state].label).join(', ') : TRACKER_STATE_TEXT[cell.state].label;
  };
  const amounts = monthSheetColumns('Master', months);
  return [
    {
      name: 'States',
      columns: [{ header: 'Master', key: 'name', width: 32 }, ...about, ...months.map((month) => ({ header: month.label, key: month.key, width: 15 }))],
      rows: ordered.map(({ group, row }) => ({ name: row.title, ...aboutRow(group, row), ...Object.fromEntries(months.map((month) => [month.key, stateText(row, month.key)])) })),
    },
    {
      name: 'Amounts',
      columns: [amounts[0], ...about, ...amounts.slice(1)],
      rows: [
        ...ordered.map(({ group, row }) => ({ ...aboutRow(group, row), ...monthSheetRow(row.title, months, Object.fromEntries(Object.entries(row.cells).map(([month, cell]) => [month, cell.amount])), row.total) })),
        monthSheetRow('Total', months, totals.months, totals.total),
      ],
    },
    {
      name: 'Every cycle',
      columns: [
        { header: 'Master', key: 'name', width: 32 }, { header: 'Cycle', key: 'cycle', width: 24 }, { header: 'Vendor', key: 'vendor', width: 24 }, { header: 'Category', key: 'category', width: 22 },
        { header: 'Project', key: 'project', width: 24 }, { header: 'Due date', key: 'due', width: 13 }, { header: 'State', key: 'state', width: 17 }, { header: 'Where it is', key: 'where', width: 24 },
        { header: 'Amount', key: 'amount', width: 14, numFmt: '#,##0.00' }, { header: 'Paid', key: 'paid', width: 14, numFmt: '#,##0.00' }, { header: 'Still to pay', key: 'outstanding', width: 14, numFmt: '#,##0.00' },
      ],
      rows: rows.flatMap((row) => Object.values(row.cells).flatMap((cell) => cell.items.map((item) => ({
        name: row.title,
        cycle: item.cycleLabel,
        vendor: item.payment?.vendorName || row.vendorName || NOT_RECORDED,
        category: item.payment?.category || row.category || NOT_RECORDED,
        project: projectOf(item.payment ?? row) || NOT_RECORDED,
        due: item.dueDate,
        state: TRACKER_STATE_TEXT[item.state].label,
        where: whereNow(item, stepOf),
        amount: item.amount,
        paid: item.paid,
        outstanding: item.outstanding,
      })))),
    },
  ];
}
