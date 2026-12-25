'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { Card } from '@/components/ui/card';
import { chartChrome } from '@/components/ui/chart';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { currency, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { daysBetween, formatDay, inrShort, monthlyCommitment, monthsFrom, percentOf, plannedCycles } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { agreementTerm, countOf, yearlyCommitment, type AgreementTerm } from './masters/master-utils';
import { PersonPicker } from './masters/person-picker';
import { useIsWorkingDay } from './masters/use-masters-overview';
import { ReportFrame } from './report-frame';
import { RP_PIN_START, RP_PIN_START_HEAD, rpAxis, RpEmpty, RpFindings, RpLegend, rpMoneyTick, RpPanel, RpStatStrip, RpTooltipBox, useRpSeries, type RpFigure, type RpFinding } from './rp-ui';
import { useMasters, useToday } from './use-rp-data';

/**
 * Renewals & Commitments: which running agreements are about to end or fall due for renewal, and
 * what the running ones cost. Active masters only — a paused or draft one commits nothing.
 */

const ALL = 'all';
const MONTHS = 12;

const BUCKETS = [
  { key: 'ended', label: 'Ended but still active', test: (days: number | null) => days !== null && days < 0 },
  { key: '30', label: 'Within 30 days', test: (days: number | null) => days !== null && days >= 0 && days <= 30 },
  { key: '60', label: '31 to 60 days', test: (days: number | null) => days !== null && days > 30 && days <= 60 },
  { key: '90', label: '61 to 90 days', test: (days: number | null) => days !== null && days > 60 && days <= 90 },
  { key: 'later', label: 'Later', test: (days: number | null) => days !== null && days > 90 },
  { key: 'none', label: 'No end date', test: (days: number | null) => days === null },
] as const;

interface Agreement {
  id: string;
  master: RecurringPaymentMaster;
  term: AgreementTerm;
  /** Negative once it has ended; null when it simply runs on. */
  daysLeft: number | null;
  bucket: (typeof BUCKETS)[number];
  yearly: number;
  owner: string;
}

const GROUPINGS = [
  { key: 'category', label: 'Category', of: (master: RecurringPaymentMaster) => master.category },
  { key: 'project', label: 'Project', of: (master: RecurringPaymentMaster) => master.projectName || (master.branchName ? `${master.branchName} (branch)` : 'No project') },
  { key: 'department', label: 'Department', of: (master: RecurringPaymentMaster) => master.department || 'No department' },
] as const;
type Grouping = (typeof GROUPINGS)[number]['key'];

interface CommitmentRow {
  name: string;
  count: number;
  monthly: number;
}

function commitmentsBy(masters: RecurringPaymentMaster[], of: (master: RecurringPaymentMaster) => string | undefined): CommitmentRow[] {
  const groups = new Map<string, CommitmentRow>();
  for (const master of masters) {
    const name = of(master)?.trim() || 'Not recorded';
    const group = groups.get(name) ?? { name, count: 0, monthly: 0 };
    group.count += 1;
    group.monthly += monthlyCommitment(master);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.monthly - a.monthly || a.name.localeCompare(b.name));
}

/** The choices one filter offers: what the active masters carry, by id where they have one. */
function choices(masters: RecurringPaymentMaster[], idOf: (master: RecurringPaymentMaster) => string | undefined, nameOf: (master: RecurringPaymentMaster) => string | undefined) {
  const found = new Map<string, string>();
  for (const master of masters) {
    const name = nameOf(master);
    if (name) found.set(idOf(master) || name, name);
  }
  return [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

const daysText = (days: number | null) => (days === null ? '—' : days < 0 ? `${-days} ago` : days === 0 ? 'Today' : String(days));
const automaticText = (master: RecurringPaymentMaster) => (master.autoGenerationEnabled === false ? 'Off' : 'On');
const share = (part: number, whole: number) => {
  const value = percentOf(part, whole);
  return value === null ? '—' : value > 0 && value < 0.5 ? '<1%' : `${value.toFixed(0)}%`;
};

export default function RenewalsReport() {
  const { users } = useAuth();
  const { rows: masters, loading, error } = useMasters();
  const { today } = useToday();
  const isWorkingDay = useIsWorkingDay();
  const [filters, setFilters] = useState({ project: ALL, department: ALL, category: ALL, owner: '' });
  const [grouping, setGrouping] = useState<Grouping>('category');

  const active = useMemo(() => masters.filter((master) => master.status === 'Active'), [masters]);
  const options = useMemo(
    () => ({
      project: choices(active, (master) => master.projectId, (master) => master.projectName),
      department: choices(active, (master) => master.departmentId, (master) => master.department),
      category: choices(active, () => undefined, (master) => master.category),
    }),
    [active],
  );
  const included = useMemo(
    () =>
      active.filter(
        (master) =>
          (filters.project === ALL || (master.projectId || master.projectName) === filters.project) &&
          (filters.department === ALL || (master.departmentId || master.department) === filters.department) &&
          (filters.category === ALL || master.category === filters.category) &&
          (!filters.owner || master.assignedTo === filters.owner),
      ),
    [active, filters],
  );

  const agreements = useMemo<Agreement[]>(() => {
    const names = new Map(users.map((user) => [user.id, user.name]));
    const rows = included.map((master): Agreement => {
      const term = agreementTerm(master, today);
      const daysLeft = term.date ? daysBetween(today, term.date) : null;
      return {
        id: master.id,
        master,
        term,
        daysLeft,
        bucket: BUCKETS.find((bucket) => bucket.test(daysLeft)) ?? BUCKETS[BUCKETS.length - 1],
        yearly: yearlyCommitment(master),
        owner: (master.assignedTo && names.get(master.assignedTo)) || master.assignedToName || 'Unassigned',
      };
    });
    return rows.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || b.yearly - a.yearly || a.master.title.localeCompare(b.master.title));
  }, [included, today, users]);

  // Every cycle of the running masters falling due in each month, raised already or not: passing no
  // payments keeps `plannedCycles` from leaving out the ones that are, or the first month would
  // always look nearly empty.
  const months = useMemo(() => {
    const columns = monthsFrom(today, MONTHS);
    const from = `${columns[0].key}-01`;
    const [year, month] = columns[MONTHS - 1].key.split('-').map(Number);
    const to = `${columns[MONTHS - 1].key}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
    const endsById = new Map(included.map((master) => [master.id, Boolean(master.endDate)]));
    const cycles = plannedCycles(included, [], { from, to }, { isWorkingDay });
    return columns.map((column) => {
      const due = cycles.filter((cycle) => cycle.dueDate.startsWith(column.key));
      const ending = due.filter((cycle) => endsById.get(cycle.masterId)).reduce((sum, cycle) => sum + cycle.amount, 0);
      const running = due.reduce((sum, cycle) => sum + cycle.amount, 0) - ending;
      return {
        ...column,
        running,
        ending,
        total: running + ending,
        count: due.length,
        ends: included.filter((master) => master.endDate?.startsWith(column.key)).map((master) => master.title),
      };
    });
  }, [included, isWorkingDay, today]);

  const groups = commitmentsBy(included, GROUPINGS.find((item) => item.key === grouping)!.of);
  const monthly = included.reduce((sum, master) => sum + monthlyCommitment(master), 0);
  const filterCount = [filters.project !== ALL, filters.department !== ALL, filters.category !== ALL, Boolean(filters.owner)].filter(Boolean).length;
  const nameOf = (list: Array<{ id: string; name: string }>, id: string) => list.find((item) => item.id === id)?.name ?? id;
  const period = [
    `As on ${formatDay(today)}`,
    filters.project === ALL ? 'All projects' : nameOf(options.project, filters.project),
    filters.department === ALL ? '' : nameOf(options.department, filters.department),
    filters.category === ALL ? '' : filters.category,
    filters.owner ? users.find((user) => user.id === filters.owner)?.name || '' : '',
  ].filter(Boolean).join(' · ');

  const sheets = (): ExcelSheet[] => [
    {
      name: 'Agreements',
      columns: [
        { header: 'Group', key: 'group', width: 24 },
        { header: 'Agreement', key: 'title', width: 34 },
        { header: 'Vendor', key: 'vendor', width: 26 },
        { header: 'Category', key: 'category', width: 22 },
        { header: 'Project or branch', key: 'scope', width: 34 },
        { header: 'Department', key: 'department', width: 24 },
        { header: 'Frequency', key: 'frequency', width: 14 },
        { header: 'Start date', key: 'start', width: 13 },
        { header: 'Ends or renews', key: 'date', width: 15 },
        { header: 'At that date', key: 'kind', width: 14 },
        { header: 'Days left', key: 'days', width: 10 },
        { header: 'Amount', key: 'amount', width: 14, numFmt: '#,##0' },
        { header: 'Value a year', key: 'yearly', width: 14, numFmt: '#,##0' },
        { header: 'Owner', key: 'owner', width: 22 },
        { header: 'Automatic generation', key: 'automatic', width: 12 },
      ],
      rows: agreements.map(({ master, term, daysLeft, bucket, yearly, owner }) => ({
        group: bucket.label,
        title: master.title,
        vendor: master.vendorName,
        category: master.category,
        scope: master.projectName || master.branchName || '',
        department: master.department || '',
        frequency: master.frequency,
        start: master.startDate,
        date: term.date ?? '',
        kind: term.kind,
        days: daysLeft ?? '',
        amount: Number(master.amount || 0),
        yearly: Math.round(yearly),
        owner,
        automatic: automaticText(master),
      })),
    },
    {
      name: 'Commitments',
      columns: [
        { header: 'By', key: 'by', width: 14 },
        { header: 'Name', key: 'name', width: 40 },
        { header: 'Masters', key: 'count', width: 10 },
        { header: 'Monthly cost', key: 'monthly', width: 16, numFmt: '#,##0' },
        { header: 'Yearly cost', key: 'yearly', width: 16, numFmt: '#,##0' },
      ],
      rows: GROUPINGS.flatMap((item) => commitmentsBy(included, item.of).map((row) => ({ by: item.label, name: row.name, count: row.count, monthly: Math.round(row.monthly), yearly: Math.round(row.monthly * 12) }))),
    },
    {
      name: 'Next 12 months',
      columns: [
        { header: 'Month', key: 'label', width: 12 },
        { header: 'No end date', key: 'running', width: 16, numFmt: '#,##0' },
        { header: 'With an end date', key: 'ending', width: 18, numFmt: '#,##0' },
        { header: 'Total due', key: 'total', width: 16, numFmt: '#,##0' },
        { header: 'Bills', key: 'count', width: 8 },
        { header: 'Agreements ending', key: 'ends', width: 60 },
      ],
      rows: months.map((month) => ({ ...month, ends: month.ends.join(', ') })),
    },
  ];

  return (
    <ReportFrame id="renewals" loading={loading} error={error} sheets={sheets} period={period}>
      <Card className="p-3 print:hidden sm:p-4">
        <FilterBar activeCount={filterCount} onClear={() => setFilters({ project: ALL, department: ALL, category: ALL, owner: '' })}>
          <Choice label="Project" all="All projects" value={filters.project} options={options.project} onChange={(project) => setFilters((now) => ({ ...now, project }))} />
          <Choice label="Department" all="All departments" value={filters.department} options={options.department} onChange={(department) => setFilters((now) => ({ ...now, department }))} />
          <Choice label="Category" all="All categories" value={filters.category} options={options.category} onChange={(category) => setFilters((now) => ({ ...now, category }))} />
          <PersonPicker label="Owner" noneLabel="All owners" value={filters.owner} onChange={(owner) => setFilters((now) => ({ ...now, owner }))} users={users} className="sm:max-w-[14rem]" />
        </FilterBar>
      </Card>

      <Figures agreements={agreements} monthly={monthly} />
      <RpFindings findings={findingsOf(agreements, months)} empty="No agreement has ended or comes up in the next 30 days, and every one has an amount." />

      <CommittedCostChart months={months} />
      <AgreementsTable agreements={agreements} />

      <TableCard
        title="Commitments"
        description="What the active masters cost at their expected amounts. A yearly bill counts as one twelfth a month."
        descriptionAs="info"
        count={groups.length}
        noun="row"
        scroll="natural"
        actions={
          <Tabs value={grouping} onValueChange={(value) => setGrouping(value as Grouping)}>
            <TabsList aria-label="Group commitments by">
              {GROUPINGS.map((item) => <TabsTrigger key={item.key} value={item.key}>{item.label}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>{GROUPINGS.find((item) => item.key === grouping)!.label}</TableHead>
              <TableHead className="text-right">Masters</TableHead>
              <TableHead className="text-right">Monthly cost</TableHead>
              <TableHead className="text-right">Yearly cost</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((group) => (
              <TableRow key={group.name}>
                <TableCell className={cn(RP_PIN_START, 'font-medium')}><span className="block max-w-[14rem] truncate sm:max-w-[28rem]" title={group.name}>{group.name}</span></TableCell>
                <TableCell className="text-right">{group.count}</TableCell>
                <TableCell className="text-right">{currency(group.monthly)}</TableCell>
                <TableCell className="text-right">{currency(group.monthly * 12)}</TableCell>
                <TableCell className="text-right">{share(group.monthly, monthly)}</TableCell>
              </TableRow>
            ))}
            {!groups.length && <TableEmpty colSpan={5}>No active master matches these filters.</TableEmpty>}
          </TableBody>
          {groups.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="text-right">{included.length}</TableCell>
                <TableCell className="text-right">{currency(monthly)}</TableCell>
                <TableCell className="text-right">{currency(monthly * 12)}</TableCell>
                <TableCell className="text-right">100%</TableCell>
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>
    </ReportFrame>
  );
}

function Choice({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: Array<{ id: string; name: string }>; onChange: (value: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="min-w-0 text-left sm:max-w-[14rem] [&>span]:truncate"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {options.map((option) => <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/* ── figures and findings ───────────────────────────────────────────────────────────────────── */

function Figures({ agreements, monthly }: { agreements: Agreement[]; monthly: number }) {
  const series = useRpSeries();
  const of = (key: (typeof BUCKETS)[number]['key']) => {
    const rows = agreements.filter((agreement) => agreement.bucket.key === key);
    return { count: rows.length, note: rows.length ? `${inrShort(rows.reduce((sum, row) => sum + row.yearly, 0))} a year` : 'None' };
  };
  const ended = of('ended');
  const [soon, next, after, none] = [of('30'), of('60'), of('90'), of('none')];
  const figures: RpFigure[] = [
    { label: 'Yearly cost', value: inrShort(monthly * 12), note: `${inrShort(monthly)} a month`, accent: series.aqua, info: 'Every active master at its expected amount, whatever its billing frequency.' },
    { label: 'Ended, still active', value: ended.count, note: ended.note, accent: series.orange, alert: ended.count > 0, info: 'The end date has passed but the master is still active. It raises no more payments: renew it with a new end date, or archive it.' },
    { label: 'Within 30 days', value: soon.count, note: soon.note, accent: series.orange },
    { label: '31 to 60 days', value: next.count, note: next.note, accent: series.orange },
    { label: '61 to 90 days', value: after.count, note: after.note, accent: series.blue },
    { label: 'No end date', value: none.count, note: none.note, accent: series.muted, info: 'These run on until somebody stops them. Yearly and Renewable masters with no end date are not counted here: they come up at the end of the year they are in.' },
  ];
  return <RpStatStrip label="Agreements by when they end" figures={figures} />;
}

function findingsOf(agreements: Agreement[], months: Array<{ label: string; total: number }>): RpFinding[] {
  const findings: RpFinding[] = [];
  const list = (rows: Agreement[]) => `${rows.slice(0, 4).map((row) => row.master.title).join(', ')}${rows.length > 4 ? ` and ${rows.length - 4} more` : ''}`;
  const ended = agreements.filter((row) => row.bucket.key === 'ended');
  if (ended.length) findings.push({ key: 'ended', tone: 'danger', title: `${countOf(ended.length, 'agreement')} ended but still active`, detail: `${list(ended)}. No more payments are raised for ${ended.length === 1 ? 'it' : 'them'}.` });
  const soon = agreements.filter((row) => row.bucket.key === '30');
  if (soon.length) findings.push({ key: 'soon', tone: 'warning', title: `${countOf(soon.length, 'agreement')} to renew or close within 30 days`, detail: list(soon) });
  const off = agreements.filter((row) => row.master.autoGenerationEnabled === false && row.bucket.key !== 'ended');
  if (off.length) findings.push({ key: 'off', tone: 'warning', title: `${countOf(off.length, 'agreement')} with automatic generation off`, detail: `${list(off)}. Payments have to be generated by hand.` });
  const unpriced = agreements.filter((row) => row.yearly <= 0);
  if (unpriced.length) findings.push({ key: 'amount', tone: 'warning', title: `${countOf(unpriced.length, 'agreement')} without an amount`, detail: `${list(unpriced)}. The cost is missing from every total here.` });
  const busiest = months.reduce((top, month) => (month.total > top.total ? month : top), months[0]);
  const average = months.reduce((sum, month) => sum + month.total, 0) / months.length;
  if (busiest && average > 0 && busiest.total > average * 1.5)
    findings.push({ key: 'peak', tone: 'info', title: `${busiest.label} is the heaviest month`, detail: `${currency(busiest.total)} falls due, against an average of ${currency(average)} a month.` });
  return findings;
}

/* ── chart ──────────────────────────────────────────────────────────────────────────────────── */

interface MonthRow {
  key: string;
  label: string;
  running: number;
  ending: number;
  total: number;
  count: number;
  ends: string[];
}

function CommittedCostChart({ months }: { months: MonthRow[] }) {
  const series = useRpSeries();
  const total = months.reduce((sum, month) => sum + month.total, 0);
  const ending = months.reduce((sum, month) => sum + month.ending, 0);
  const lapsing = months.reduce((sum, month) => sum + month.ends.length, 0);
  return (
    <RpPanel
      title="Committed cost over the next 12 months"
      info="Every bill the active masters will bring, by the month it falls due, at the expected amount and whether or not the payment has been raised yet. An agreement drops out after its end date; one without an end date carries on."
      aside={<RpLegend items={[{ label: 'No end date', color: series.blue }, { label: 'With an end date', color: series.orange }]} />}
    >
      {total > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
              <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
              <XAxis {...rpAxis} dataKey="label" minTickGap={8} />
              <YAxis {...rpAxis} width={62} tickFormatter={rpMoneyTick} />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const row = active ? (payload?.[0]?.payload as MonthRow | undefined) : undefined;
                  if (!row) return null;
                  return (
                    <RpTooltipBox
                      title={row.label}
                      rows={[
                        { label: 'Due in all', value: currency(row.total), strong: true },
                        { label: 'No end date', value: currency(row.running), color: series.blue },
                        { label: 'With an end date', value: currency(row.ending), color: series.orange },
                        { label: 'Bills', value: String(row.count) },
                        ...(row.ends.length ? [{ label: 'Agreements ending', value: String(row.ends.length) }] : []),
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="running" stackId="cost" fill={series.blue} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={32} isAnimationActive={false} />
              <Bar dataKey="ending" stackId="cost" fill={series.orange} stroke={chartChrome.surface} strokeWidth={1} radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
          <p className="mt-2 text-sm text-muted-foreground">
            {currency(total)} falls due from {months[0].label} to {months[months.length - 1].label}, {currency(ending)} of it under agreements with an end date.
            {lapsing ? ` ${countOf(lapsing, 'agreement')} ${lapsing === 1 ? 'ends' : 'end'} in that time.` : ' None of them ends in that time.'}
          </p>
        </>
      ) : (
        <RpEmpty>Nothing falls due in the next 12 months for these filters.</RpEmpty>
      )}
    </RpPanel>
  );
}

/* ── agreements ─────────────────────────────────────────────────────────────────────────────── */

function AgreementsTable({ agreements }: { agreements: Agreement[] }) {
  return (
    <TableCard
      title="Agreements by end date"
      description="Active masters. One with an end date is listed by it. A Yearly or Renewable one without an end date is listed by the end of the year it is in, when it falls due for renewal."
      descriptionAs="info"
      count={agreements.length}
      noun="agreement"
      scroll="natural"
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={RP_PIN_START_HEAD}>Agreement</TableHead>
            <TableHead>Vendor</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>At that date</TableHead>
            <TableHead className="text-right">Days left</TableHead>
            <TableHead className="text-right">Value a year</TableHead>
            <TableHead>Owner</TableHead>
            <TableHead>Automatic</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {BUCKETS.map((bucket) => {
            const rows = agreements.filter((agreement) => agreement.bucket.key === bucket.key);
            if (!rows.length) return null;
            return (
              <Fragment key={bucket.key}>
                <TableRow className="bg-muted hover:bg-muted">
                  <TableCell colSpan={9} className="py-1.5 text-xs font-semibold">
                    <span className={cn(bucket.key === 'ended' && 'text-rose-700')}>{bucket.label}</span>
                    <span className="ml-2 font-normal text-muted-foreground">
                      {countOf(rows.length, 'agreement')}, {currency(rows.reduce((sum, row) => sum + row.yearly, 0))} a year
                    </span>
                  </TableCell>
                </TableRow>
                {rows.map(({ id, master, term, daysLeft, yearly, owner }) => (
                  <TableRow key={id} className="whitespace-nowrap">
                    <TableCell className={cn(RP_PIN_START, 'font-medium')}>
                      <Link className="block max-w-[12rem] truncate text-primary hover:underline 2xl:max-w-[20rem]" title={master.title} href={`/recurring-payments/masters/${id}`}>{master.title}</Link>
                    </TableCell>
                    <TableCell><span className="block max-w-[9rem] truncate 2xl:max-w-[16rem]" title={master.vendorName}>{master.vendorName}</span></TableCell>
                    <TableCell><span className="block max-w-[8rem] truncate 2xl:max-w-[14rem]" title={master.category}>{master.category}</span></TableCell>
                    <TableCell>{formatDay(term.date)}</TableCell>
                    <TableCell>{term.kind}</TableCell>
                    <TableCell className={cn('text-right', daysLeft !== null && daysLeft <= 30 && 'font-medium text-rose-700')}>{daysText(daysLeft)}</TableCell>
                    <TableCell className="text-right">{yearly > 0 ? currency(yearly) : 'Not set'}</TableCell>
                    <TableCell><span className="block max-w-[8rem] truncate 2xl:max-w-[14rem]" title={owner}>{owner}</span></TableCell>
                    <TableCell>{automaticText(master)}</TableCell>
                  </TableRow>
                ))}
              </Fragment>
            );
          })}
          {!agreements.length && <TableEmpty colSpan={9}>No active master matches these filters.</TableEmpty>}
        </TableBody>
      </Table>
    </TableCard>
  );
}
