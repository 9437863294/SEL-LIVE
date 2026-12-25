'use client';

/**
 * On-Time Payment: how many payments were made by their last acceptable date (due date plus grace),
 * by month, vendor, owner and category, and which were late, by how long and where they waited.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarDays, Timer, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, LabelList, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { chartChrome } from '@/components/ui/chart';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { financialYearOf, financialYearsOf, formatDay } from '@/lib/recurring-payments-analytics';
import { personOptionLabel } from '@/lib/people-directory';
import type { ExcelSheet } from '@/lib/report-excel';
import { departmentNameOf, excelDay, inScope, isInPeriod, namesUsed, periodColumns, periodLine, plural, projectNameOf, type ScopeNames } from './dashboard/figures';
import { FilterSelect, ViewSwitch } from './dashboard/parts';
import { ReportFrame } from './report-frame';
import { cn } from '@/lib/utils';
import { RP_PIN_START, RP_PIN_START_HEAD, RpEmpty, RpFilterField, RpLegend, RpMoreFilters, RpPanel, RpStatStrip, RpTooltipBox, rpAxis, useRpSeries, RP_TITLE } from './rp-ui';
import { judgePayments, punctualityBy, punctualityByPeriod, punctualityOf, slowestStep, type PeriodPunctuality, type PunctualityGroup } from './timeliness-figures';
import { useGlobalScopes } from './use-global-scopes';
import { useObligations, useToday } from './use-rp-data';

const PAGE_SIZE = 50;
const percent = (value: number | null) => (value === null ? '—' : `${value.toFixed(0)}%`);
const daysText = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)} ${value.toFixed(1) === '1.0' ? 'day' : 'days'}`);
/** Time at a step: whole hours under a day, then days to one place. */
const waitText = (days: number) => (days < 1 ? (Math.round(days * 24) < 1 ? 'Under an hour' : plural(Math.round(days * 24), 'hour')) : daysText(days));

type GroupBy = 'vendor' | 'owner' | 'category';
const GROUP_LABEL: Record<GroupBy, string> = { vendor: 'Vendor', owner: 'Owner', category: 'Category' };

const allFilters = (today: string) => ({ search: '', year: financialYearOf(today), vendor: 'all', category: 'all', project: 'all', department: 'all', branch: 'all', owner: 'all' });
type Filters = ReturnType<typeof allFilters>;

export default function TimelinessReport() {
  const router = useRouter();
  const { users } = useAuth();
  const { rows: payments, loading, error } = useObligations();
  const { projects, departments } = useGlobalScopes();
  const { today } = useToday();
  const series = useRpSeries();
  const [filters, setFilters] = useState<Filters>(() => allFilters(today));
  const [groupBy, setGroupBy] = useState<GroupBy>('vendor');
  const [page, setPage] = useState(1);

  const change = (next: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(1);
  };

  const names = useMemo<ScopeNames>(
    () => ({ projects: new Map(projects.map((project) => [project.id, project.projectName])), departments: new Map(departments.map((department) => [department.id, department.name])) }),
    [projects, departments],
  );
  const people = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const ownerOf = useMemo(() => (payment: PaymentObligation) => (payment.assignedTo ? people.get(payment.assignedTo)?.name || 'Someone no longer a user' : 'No owner'), [people]);

  const options = useMemo(
    () => ({
      years: financialYearsOf(payments, today),
      vendors: [...new Set(payments.map((payment) => payment.vendorName).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
      categories: namesUsed(payments, (payment) => payment.category),
      projects: namesUsed(payments, (payment) => projectNameOf(payment, names)),
      departments: namesUsed(payments, (payment) => departmentNameOf(payment, names)),
      branches: namesUsed(payments, (payment) => payment.branchName),
      owners: [...new Set(payments.map((payment) => payment.assignedTo).filter((id): id is string => Boolean(id)))]
        .map((id) => ({ value: id, label: people.has(id) ? personOptionLabel(people.get(id)!) : 'Someone no longer a user' }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    }),
    [payments, names, people, today],
  );

  const result = useMemo(() => {
    const words = filters.search.trim().toLowerCase();
    return judgePayments(
      payments.filter(
        (payment) =>
          isInPeriod(payment.dueDate, { year: filters.year, from: '', to: '' }) &&
          inScope(payment, filters, names) &&
          (filters.vendor === 'all' || payment.vendorName === filters.vendor) &&
          (filters.owner === 'all' || payment.assignedTo === filters.owner) &&
          (!words || `${payment.title} ${payment.vendorName} ${payment.category}`.toLowerCase().includes(words)),
      ),
    );
  }, [payments, filters, names]);
  const overall = useMemo(() => punctualityOf('All', result.judged), [result]);
  const byPeriod = useMemo(() => punctualityByPeriod(periodColumns(filters.year, options.years, today), result.judged), [result, filters.year, options.years, today]);
  const groups = useMemo<Record<GroupBy, PunctualityGroup[]>>(
    () => ({
      vendor: punctualityBy(result.judged, (payment) => payment.vendorName, 'Not recorded'),
      owner: punctualityBy(result.judged, ownerOf, 'No owner'),
      category: punctualityBy(result.judged, (payment) => payment.category, 'Not recorded'),
    }),
    [result, ownerOf],
  );
  const late = useMemo(
    () =>
      result.judged
        .filter((row) => row.daysLate > 0)
        .sort((a, b) => b.daysLate - a.daysLate || Number(b.payment.paidAmount) - Number(a.payment.paidAmount))
        .map((row) => ({ ...row, slowest: slowestStep(row.payment) })),
    [result],
  );

  const pages = Math.max(1, Math.ceil(late.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const defaults = allFilters(today);
  const changedKeys = (Object.keys(defaults) as Array<keyof Filters>).filter((key) => key !== 'search' && filters[key] !== defaults[key]);
  const moreCount = changedKeys.filter((key) => !['year', 'vendor', 'category'].includes(key)).length;
  const unit = filters.year === 'all' ? 'year' : 'month';
  const leftOut = result.noDate + result.noAmount;

  function sheets(): ExcelSheet[] {
    const groupColumns = (name: string) => [
      { header: name, key: 'name', width: 34 },
      { header: 'Paid', key: 'paid', width: 10 },
      { header: 'On time', key: 'onTime', width: 10 },
      { header: 'Late', key: 'late', width: 10 },
      { header: 'On time %', key: 'onTimePercent', width: 12, numFmt: '0.0' },
      { header: 'Average days late', key: 'averageDaysLate', width: 18, numFmt: '0.0' },
      { header: 'Longest days late', key: 'longest', width: 18 },
    ];
    return [
      {
        name: 'Late payments',
        columns: [
          { header: 'Payment', key: 'title', width: 38 },
          { header: 'Vendor', key: 'vendor', width: 28 },
          { header: 'Category', key: 'category', width: 22 },
          { header: 'Project', key: 'project', width: 24 },
          { header: 'Owner', key: 'owner', width: 24 },
          { header: 'Due date', key: 'due', width: 14, numFmt: 'dd-mmm-yyyy' },
          { header: 'Grace ended', key: 'grace', width: 14, numFmt: 'dd-mmm-yyyy' },
          { header: 'Paid on', key: 'paidOn', width: 14, numFmt: 'dd-mmm-yyyy' },
          { header: 'Days late', key: 'daysLate', width: 11 },
          { header: 'Paid', key: 'paid', width: 16, numFmt: '#,##0.00' },
          { header: 'Longest at step', key: 'step', width: 26 },
          { header: 'Days at that step', key: 'stepDays', width: 18, numFmt: '0.0' },
        ],
        rows: late.map(({ payment, daysLate, slowest }) => ({
          title: payment.title,
          vendor: payment.vendorName,
          category: payment.category,
          project: projectNameOf(payment, names),
          owner: ownerOf(payment),
          due: excelDay(payment.dueDate),
          grace: excelDay(payment.overdueDate || payment.dueDate),
          paidOn: excelDay(payment.paymentDate),
          daysLate,
          paid: Number(payment.paidAmount || 0),
          step: slowest?.step ?? 'Not recorded',
          stepDays: slowest?.days ?? null,
        })),
      },
      { name: `By ${unit}`, columns: groupColumns(unit === 'year' ? 'Year due' : 'Month due'), rows: byPeriod.map((group) => ({ ...group })) },
      ...(['vendor', 'owner', 'category'] as const).map((key) => ({ name: `By ${key}`, columns: groupColumns(GROUP_LABEL[key]), rows: groups[key].map((group) => ({ ...group })) })),
      {
        name: 'Coverage',
        columns: [{ header: 'Payments', key: 'what', width: 46 }, { header: 'Count', key: 'count', width: 12 }],
        rows: [
          { what: 'Paid, and judged here', count: overall.paid },
          { what: 'Paid, left out: no payment date', count: result.noDate },
          { what: 'Marked paid, left out: no amount paid', count: result.noAmount },
        ],
      },
    ];
  }

  return (
    <ReportFrame
      id="timeliness"
      loading={loading}
      error={error}
      sheets={sheets}
      period={periodLine(filters.year, filters.vendor, filters.category, filters.project, filters.department, filters.branch, filters.owner !== 'all' && people.get(filters.owner)?.name)}
    >
      <FilterBar
        className="print:hidden"
        search={{ value: filters.search, onChange: (search) => change({ search }), placeholder: 'Search payment or vendor' }}
        activeCount={changedKeys.length}
        onClear={() => {
          setFilters(defaults);
          setPage(1);
        }}
      >
        <FilterSelect label="Financial year" value={filters.year} all="All years" options={options.years.map((value) => ({ value, label: `FY ${value}` }))} onChange={(year) => change({ year })} />
        <FilterSelect label="Vendor" value={filters.vendor} all="All vendors" options={options.vendors} onChange={(vendor) => change({ vendor })} className="sm:max-w-[13rem]" />
        <FilterSelect label="Category" value={filters.category} all="All categories" options={options.categories} onChange={(category) => change({ category })} className="sm:max-w-[13rem]" />
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Owner" htmlFor="rp-time-owner">
            <FilterSelect id="rp-time-owner" label="Owner" value={filters.owner} all="Everyone" options={options.owners} onChange={(owner) => change({ owner })} />
          </RpFilterField>
          <RpFilterField label="Project" htmlFor="rp-time-project">
            <FilterSelect id="rp-time-project" label="Project" value={filters.project} all="All projects" options={options.projects} onChange={(project) => change({ project })} />
          </RpFilterField>
          <RpFilterField label="Department" htmlFor="rp-time-department">
            <FilterSelect id="rp-time-department" label="Department" value={filters.department} all="All departments" options={options.departments} onChange={(department) => change({ department })} />
          </RpFilterField>
          <RpFilterField label="Branch" htmlFor="rp-time-branch">
            <FilterSelect id="rp-time-branch" label="Branch" value={filters.branch} all="All branches" options={options.branches} onChange={(branch) => change({ branch })} />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="On-time payment"
        figures={[
          { label: 'Paid on time', value: percent(overall.onTimePercent), accent: series.blue, note: overall.paid ? `${overall.onTime.toLocaleString('en-IN')} of ${plural(overall.paid, 'payment')}` : 'nothing paid in this period', info: 'Fully paid payments due in this period whose last payment was made by the due date plus the grace period. Payments still unpaid are not here; see Overdue Payments.' },
          { label: 'Paid late', value: overall.late.toLocaleString('en-IN'), accent: series.orange, note: overall.late === 1 ? 'payment' : 'payments' },
          { label: 'Average when late', value: daysText(overall.averageDaysLate), accent: '#d97706', note: 'over the late ones only' },
          { label: 'Longest delay', value: overall.late ? plural(overall.longest, 'day') : '—', accent: '#e11d48' },
          {
            label: 'Left out',
            value: leftOut.toLocaleString('en-IN'),
            accent: series.muted,
            alert: leftOut > 0,
            note: result.noAmount ? `${result.noDate} with no payment date, ${result.noAmount} with no amount` : 'paid, with no payment date',
            info: 'Payments marked as paid that cannot be judged, because no payment date (or no paid amount) was recorded on them. They are in none of the other figures.',
          },
        ]}
      />

      <RpPanel
        icon={CalendarDays}
        title={`On time and late, by ${unit} due`}
        info="Each bar is the payments due in that period that have since been paid. The percentage above it is the share paid on time."
        aside={<RpLegend items={[{ label: 'On time', color: series.blue }, { label: 'Late', color: series.orange }]} />}
      >
        <PunctualityChart data={byPeriod} unit={unit} />
      </RpPanel>

      <TableCard
        icon={Users}
        title={`By ${groupBy}`}
        count={groups[groupBy].length}
        noun="row"
        description="Those with the most late payments first."
        descriptionAs="info"
        actions={<ViewSwitch label="Group by" value={groupBy} onChange={setGroupBy} options={(['vendor', 'owner', 'category'] as const).map((value) => ({ value, label: GROUP_LABEL[value] }))} />}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>{GROUP_LABEL[groupBy]}</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">On time</TableHead>
              <TableHead className="text-right">Late</TableHead>
              <TableHead className="text-right">On time %</TableHead>
              <TableHead className="text-right">Average when late</TableHead>
              <TableHead className="text-right">Longest delay</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups[groupBy].map((group) => (
              <TableRow key={group.name}>
                <TableCell className={RP_PIN_START}>
                  <span className="block max-w-[16rem] truncate font-medium" title={group.name}>{group.name}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{group.paid.toLocaleString('en-IN')}</TableCell>
                <TableCell className="text-right tabular-nums">{group.onTime.toLocaleString('en-IN')}</TableCell>
                <TableCell className="text-right tabular-nums">{group.late.toLocaleString('en-IN')}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{percent(group.onTimePercent)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{daysText(group.averageDaysLate)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{group.late ? plural(group.longest, 'day') : '—'}</TableCell>
              </TableRow>
            ))}
            {!groups[groupBy].length && <TableEmpty colSpan={7}>No payments were paid in this period.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard
        icon={Timer}
        title="Late payments"
        count={late.length}
        noun="payment"
        description="Days late are counted from the end of the grace period. The longest step is where the payment waited most before it was paid, in calendar days, from the times in its history; older payments may not have them."
        descriptionAs="info"
        footer={late.length > PAGE_SIZE ? <Pager page={current} pages={pages} total={late.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Paid on</TableHead>
              <TableHead className="text-right">Days late</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead>Longest step</TableHead>
              <TableHead className="text-right">Time there</TableHead>
              <TableHead>Owner</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {late.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(({ payment, daysLate, slowest }) => {
              const href = `/recurring-payments/payments/${payment.id}`;
              return (
                <TableRow key={payment.id} className="cursor-pointer" onClick={() => router.push(href)}>
                  <TableCell className={RP_PIN_START}>
                    <Link href={href} onClick={(event) => event.stopPropagation()} className={cn(RP_TITLE, 'hover:underline')} title={payment.title}>
                      {payment.title}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[11rem] truncate" title={payment.vendorName}>{payment.vendorName || '—'}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(payment.dueDate)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(payment.paymentDate)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      {daysLate > 30 && <AlertTriangle className="h-3.5 w-3.5 text-rose-700" aria-label="More than 30 days late" />}
                      {daysLate}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{currency(Number(payment.paidAmount || 0))}</TableCell>
                  <TableCell>
                    <span className="block max-w-[11rem] truncate" title={slowest?.step}>{slowest?.step ?? 'Not recorded'}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{slowest ? waitText(slowest.days) : '—'}</TableCell>
                  <TableCell>
                    <span className="block max-w-[10rem] truncate" title={ownerOf(payment)}>{ownerOf(payment)}</span>
                  </TableCell>
                </TableRow>
              );
            })}
            {!late.length && <TableEmpty colSpan={9}>{overall.paid ? 'Every payment here was made on time.' : 'No payments were paid in this period.'}</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>
    </ReportFrame>
  );
}

function PunctualityChart({ data, unit }: { data: PeriodPunctuality[]; unit: 'month' | 'year' }) {
  const series = useRpSeries();
  if (!data.some((period) => period.paid)) return <RpEmpty className="min-h-56">No payments due in this period have been paid.</RpEmpty>;
  const points = data.map((period) => ({ ...period, share: period.paid ? percent(period.onTimePercent) : '' }));
  return (
    <>
      <div className="h-60" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} margin={{ top: 18, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={chartChrome.grid} vertical={false} />
            <XAxis dataKey="name" {...rpAxis} interval="preserveStartEnd" minTickGap={4} />
            <YAxis {...rpAxis} width={36} allowDecimals={false} />
            <Tooltip
              cursor={chartChrome.cursor}
              content={({ active, payload }) => {
                const period = active ? (payload?.[0]?.payload as PeriodPunctuality | undefined) : undefined;
                if (!period) return null;
                return (
                  <RpTooltipBox
                    title={period.name}
                    rows={
                      period.paid
                        ? [
                            { label: 'On time', value: String(period.onTime), color: series.blue },
                            { label: 'Late', value: String(period.late), color: series.orange },
                            { label: 'Paid on time', value: percent(period.onTimePercent), strong: true },
                            { label: 'Average when late', value: daysText(period.averageDaysLate) },
                          ]
                        : [{ label: 'Paid', value: 'None yet' }]
                    }
                  />
                );
              }}
            />
            <Bar
              dataKey="onTime"
              stackId="paid"
              fill={series.blue}
              maxBarSize={24}
              isAnimationActive={false}
              shape={(props: unknown) => {
                const bar = props as { payload: PeriodPunctuality };
                return <Rectangle {...bar} radius={bar.payload.late ? 0 : [4, 4, 0, 0]} />;
              }}
            />
            <Bar dataKey="late" stackId="paid" fill={series.orange} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey="share" position="top" fontSize={11} fill={chartChrome.axis} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Payments on time and late, by {unit} due</caption>
        <thead>
          <tr>
            <th scope="col">{unit === 'month' ? 'Month' : 'Financial year'}</th>
            <th scope="col">On time</th>
            <th scope="col">Late</th>
            <th scope="col">Paid on time</th>
          </tr>
        </thead>
        <tbody>
          {data.map((period) => (
            <tr key={period.key}>
              <th scope="row">{period.name}</th>
              <td>{period.onTime}</td>
              <td>{period.late}</td>
              <td>{period.paid ? percent(period.onTimePercent) : 'None paid'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
