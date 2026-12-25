'use client';

/**
 * Expense Summary: the bills actually received, one row each. Unlike the forecast it leaves out
 * anything that is only scheduled; unlike the paid reports it counts a bill whether or not it has
 * been paid yet.
 */

import { useId, useMemo, useState } from 'react';
import { Ban, CalendarOff, Info } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { currency, isOpenObligation, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { VOIDED_PAYMENT_STATUSES, addDaysTo, financialYearOf, financialYearRange, formatDay, isVoided } from '@/lib/recurring-payments-analytics';
import { ReportFrame } from '../report-frame';
import { RpBarList, RpFilterField, RpPanel, RpStatStrip, useRpSeries } from '../rp-ui';
import { useObligations, useToday } from '../use-rp-data';
import { MonthBars, type MonthPoint } from './charts';
import { NOT_RECORDED, itemFromPayment, paymentHref, scopeFromQuery, type DueItem } from './due-items';
import { monthPeriods } from './forecast';
import { dueItemColumns } from './item-columns';
import { CellLink, CellText, EXCEL_DATE, EXCEL_MONEY, ReportNote, ReportTable, excelDay, sheetOf, useReportColumns, type ReportColumn } from './report-table';
import { DateRangeFields, FilterSwitch, ScopeFilterCard, useScopeFilters } from './scope-filters';
import { useWhoHolds } from './use-due-data';

type DateBasis = 'billReceivedDate' | 'billDate' | 'dueDate' | 'paymentDate';

const DATE_BASES: Record<DateBasis, { label: string; column: string }> = {
  billReceivedDate: { label: 'By date received', column: 'Received' },
  billDate: { label: 'By bill date', column: 'Bill date' },
  dueDate: { label: 'By due date', column: 'Due date' },
  paymentDate: { label: 'By payment date', column: 'Paid on' },
};

/** A bill entered through the workflow stores when it was received; one entered by hand may only have its own date. */
function dateOf(payment: PaymentObligation, basis: DateBasis): string {
  const value = basis === 'billReceivedDate' ? payment.billReceivedDate || payment.billDate : payment[basis];
  return (value || '').slice(0, 10);
}

/** What will leave the bank: the recorded net, else the bill less the TDS and deductions recorded on it. */
function netOf(payment: PaymentObligation): number {
  if (payment.netPayableAmount) return Number(payment.netPayableAmount);
  return Math.max(0, Number(payment.billAmount || 0) - Number(payment.tdsAmount || 0) - Number(payment.deductionAmount || 0) + Number(payment.adjustmentAmount || 0));
}

type Preset = 'today' | 'last7' | 'last30' | 'month' | 'lastMonth' | 'year' | 'lastYear' | 'all' | 'custom';

function presetRanges(today: string): Record<Exclude<Preset, 'custom'>, { label: string; from: string; to: string }> {
  const month = today.slice(0, 7);
  const lastMonthEnd = addDaysTo(`${month}-01`, -1);
  const year = financialYearRange(financialYearOf(today));
  const lastYearName = financialYearOf(addDaysTo(year.from, -1));
  return {
    today: { label: 'Today', from: today, to: today },
    last7: { label: 'Last 7 days', from: addDaysTo(today, -6), to: today },
    last30: { label: 'Last 30 days', from: addDaysTo(today, -29), to: today },
    month: { label: 'This month', from: `${month}-01`, to: today },
    lastMonth: { label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    year: { label: `This year, FY ${financialYearOf(today)}`, ...year },
    lastYear: { label: `Last year, FY ${lastYearName}`, ...financialYearRange(lastYearName) },
    all: { label: 'All time', from: '', to: '' },
  };
}

interface PeriodState {
  preset: Preset;
  from: string;
  to: string;
  basis: DateBasis;
}

/**
 * From the reports page: this financial year, by the date bills came in. From a link, what this
 * address has always meant: `from` / `to` are due dates unless `dateField` says otherwise, and a link
 * with no dates covers all time.
 */
function openingPeriod(params: URLSearchParams, today: string): PeriodState {
  const asked = params.get('dateField') as DateBasis | null;
  const from = (params.get('from') || '').trim();
  const to = (params.get('to') || '').trim();
  const days = Math.floor(Number(params.get('days') || 0));
  const basis = asked && asked in DATE_BASES ? asked : from || to ? 'dueDate' : 'billReceivedDate';
  if (from || to) return { preset: 'custom', from, to, basis };
  if (days > 0) return { preset: 'custom', from: addDaysTo(today, -(days - 1)), to: today, basis };
  return { preset: [...params.keys()].some((key) => key !== 'dateField') ? 'all' : 'year', from: '', to: '', basis };
}

const MAX_CHART_MONTHS = 24;
const counted = (count: number, noun = 'bill') => `${count} ${noun}${count === 1 ? '' : 's'}`;

export default function ExpenseReport({ params }: { params: URLSearchParams }) {
  const { today } = useToday();
  const { rows, loading, error } = useObligations();
  const who = useWhoHolds();
  const series = useRpSeries();
  const basisId = useId();
  const [state, setState] = useState(() => openingPeriod(params, today));
  const [startScope] = useState(() => scopeFromQuery(params));
  const [withVoided, setWithVoided] = useState(() => VOIDED_PAYMENT_STATUSES.some((status) => status === startScope.status));

  const presets = useMemo(() => presetRanges(today), [today]);
  const range = state.preset === 'custom' ? { label: 'Chosen dates', from: state.from, to: state.to } : presets[state.preset];

  // `== null` rather than falsy, so a bill of ₹0 still counts as received.
  const received = useMemo(() => rows.filter((row) => row.billAmount != null).map(itemFromPayment), [rows]);
  const listed = useMemo(() => (withVoided ? received : received.filter((item) => item.payment && !isVoided(item.payment))), [received, withVoided]);
  const scope = useScopeFilters(listed, startScope);
  const { matches } = scope;

  const { items, undated, voidedLeftOut } = useMemo(() => {
    const date = (item: DueItem) => (item.payment ? dateOf(item.payment, state.basis) : '');
    const inRange = (item: DueItem) => {
      const value = date(item);
      if (!range.from && !range.to) return true;
      return Boolean(value) && (!range.from || value >= range.from) && (!range.to || value <= range.to);
    };
    const matching = listed.filter(matches);
    return {
      items: matching.filter(inRange).sort((a, b) => date(b).localeCompare(date(a)) || a.title.localeCompare(b.title)),
      undated: matching.filter((item) => !date(item)),
      voidedLeftOut: withVoided ? [] : received.filter((item) => item.payment && isVoided(item.payment) && matches(item) && inRange(item)),
    };
  }, [listed, received, matches, state.basis, range.from, range.to, withVoided]);

  // Totals never count a cancelled, waived or rejected payment, even while the list shows it.
  const counts = useMemo(() => items.flatMap((item) => (item.payment && !isVoided(item.payment) ? [item.payment] : [])), [items]);
  const sum = (read: (payment: PaymentObligation) => number) => counts.reduce((total, payment) => total + read(payment), 0);
  const billed = sum((payment) => Number(payment.billAmount || 0));
  const taxed = counts.filter((payment) => payment.taxAmount != null);
  const estimated = counts.filter((payment) => Number(payment.expectedAmount) > 0);
  const overEstimate = estimated.reduce((total, payment) => total + Number(payment.billAmount || 0) - Number(payment.expectedAmount), 0);
  const paidBills = counts.filter((payment) => Number(payment.paidAmount) > 0);
  const owing = counts.filter((payment) => isOpenObligation(payment) && outstandingAmountOf(payment) > 0);

  const { points, monthsCut } = useMemo(() => {
    const dated = counts.map((payment) => ({ payment, date: dateOf(payment, state.basis) })).filter((entry) => entry.date);
    if (!dated.length) return { points: [] as MonthPoint[], monthsCut: false };
    const dates = dated.map((entry) => entry.date).sort();
    const last = dates[dates.length - 1] > today ? dates[dates.length - 1] : range.to && range.to < today ? range.to : today;
    const months = monthPeriods(`${(range.from || dates[0]).slice(0, 7)}-01`, last);
    return {
      points: months.slice(-MAX_CHART_MONTHS).map((month): MonthPoint => {
        const bills = dated.filter((entry) => entry.date.startsWith(month.key));
        return {
          key: month.key,
          label: month.short,
          title: new Date(`${month.key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
          amount: bills.reduce((total, entry) => total + Number(entry.payment.billAmount || 0), 0),
          count: bills.length,
        };
      }),
      monthsCut: months.length > MAX_CHART_MONTHS,
    };
  }, [counts, state.basis, range.from, range.to, today]);
  const categories = useMemo(() => {
    const groups = new Map<string, { name: string; count: number; amount: number }>();
    for (const payment of counts) {
      const name = payment.category?.trim() || NOT_RECORDED;
      const group = groups.get(name) ?? { name, count: 0, amount: 0 };
      groups.set(name, { name, count: group.count + 1, amount: group.amount + Number(payment.billAmount || 0) });
    }
    return [...groups.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  }, [counts]);

  const columnSet = useMemo(() => dueItemColumns({ today, who, canOpenMasters: false }), [today, who]);
  const columns = useMemo<ReportColumn<DueItem>[]>(() => {
    const live = (list: readonly DueItem[], read: (payment: PaymentObligation) => number) =>
      currency(list.reduce((total, item) => total + (item.payment && !isVoided(item.payment) ? read(item.payment) : 0), 0));
    const money = (key: string, label: string, read: (payment: PaymentObligation) => number | undefined, optional = false): ReportColumn<DueItem> => ({
      key,
      label,
      numeric: true,
      optional,
      cell: (item) => {
        const value = item.payment && read(item.payment);
        return value == null ? '—' : currency(value);
      },
      excel: (item) => (item.payment ? read(item.payment) ?? null : null),
      excelFormat: EXCEL_MONEY,
      total: (list) => live(list, (payment) => read(payment) ?? 0),
    });
    const day = (basis: DateBasis): ReportColumn<DueItem> => ({
      key: basis,
      label: DATE_BASES[basis].column,
      // The date the list is chosen and sorted by is always on it.
      always: basis === state.basis,
      optional: basis !== 'billDate',
      cell: (item) => formatDay(item.payment && dateOf(item.payment, basis)),
      excel: (item) => excelDay(item.payment && dateOf(item.payment, basis)),
      excelFormat: EXCEL_DATE,
      excelWidth: 14,
    });
    return [
      { ...columnSet.payment, cell: (item) => <CellLink href={paymentHref(item.id)} className="min-w-[8.5rem] max-w-[10.5rem]">{item.title}</CellLink> },
      day(state.basis),
      { ...columnSet.billNumber, optional: false, cell: (item) => <CellText className="max-w-[5rem]">{item.billNumber}</CellText> },
      ...(state.basis === 'billDate' ? [] : [day('billDate')]),
      { ...columnSet.vendor, cell: (item) => <CellText className="max-w-[7.5rem]">{item.vendorName}</CellText> },
      money('billAmount', 'Amount', (payment) => Number(payment.billAmount || 0)),
      money('tax', 'Tax', (payment) => (payment.taxAmount == null ? undefined : Number(payment.taxAmount))),
      money('net', 'Net payable', netOf),
      { ...columnSet.status, cell: (item) => <StatusBadge status={item.status} /> },
      columnSet.category, columnSet.project, columnSet.department, columnSet.branch, columnSet.owner,
      ...(['billReceivedDate', 'dueDate', 'paymentDate'] as const).filter((basis) => basis !== state.basis).map(day),
      money('expected', 'Expected', (payment) => Number(payment.expectedAmount || 0), true),
      money('tds', 'TDS', (payment) => (payment.tdsAmount == null ? undefined : Number(payment.tdsAmount)), true),
      money('deduction', 'Other deductions', (payment) => (payment.deductionAmount == null ? undefined : Number(payment.deductionAmount)), true),
      money('paid', 'Paid', (payment) => Number(payment.paidAmount || 0), true),
      money('owedNow', 'Still owed', (payment) => (isOpenObligation(payment) ? outstandingAmountOf(payment) : 0), true),
      columnSet.source, columnSet.reference,
    ];
  }, [columnSet, state.basis]);
  const { shown, picker } = useReportColumns('expenses', columns);
  const groups = useMemo(() => [{ key: 'all', label: '', rows: items }], [items]);

  const rangeText = range.from && range.to ? `${formatDay(range.from)} to ${formatDay(range.to)}` : range.from ? `From ${formatDay(range.from)}` : range.to ? `Up to ${formatDay(range.to)}` : 'All time';
  const period = [rangeText, DATE_BASES[state.basis].label.toLowerCase(), ...scope.described].join(' · ');

  return (
    <ReportFrame
      id="expenses"
      loading={loading}
      error={error}
      period={period}
      sheets={() => [
        sheetOf('Bills received', columns, items),
        {
          name: 'By month',
          columns: [{ header: 'Month', key: 'title', width: 20 }, { header: 'Bills', key: 'count', width: 10 }, { header: 'Amount', key: 'amount', width: 18, numFmt: EXCEL_MONEY }],
          rows: points.map(({ title, count, amount }) => ({ title, count, amount })),
        },
        {
          name: 'By category',
          columns: [{ header: 'Category', key: 'name', width: 28 }, { header: 'Bills', key: 'count', width: 10 }, { header: 'Amount', key: 'amount', width: 18, numFmt: EXCEL_MONEY }],
          rows: categories.map(({ name, count, amount }) => ({ name, count, amount })),
        },
      ]}
    >
      <ScopeFilterCard
        scope={scope}
        omit={['basis']}
        before={
          <Select value={state.preset} onValueChange={(preset) => setState((current) => ({ ...current, preset: preset as Preset, from: preset === 'custom' ? range.from : '', to: preset === 'custom' ? range.to : '' }))}>
            <SelectTrigger aria-label="Period" className="text-left [&>span]:truncate">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['year', 'lastYear', 'month', 'lastMonth', 'last30', 'last7', 'today', 'all'] as const).map((preset) => (
                <SelectItem key={preset} value={preset}>{presets[preset].label}</SelectItem>
              ))}
              <SelectItem value="custom">Chosen dates</SelectItem>
            </SelectContent>
          </Select>
        }
        more={
          <>
            <DateRangeFields from={range.from} to={range.to} onChange={(dates) => setState((current) => ({ ...current, preset: dates.from || dates.to ? 'custom' : 'all', ...dates }))} />
            <RpFilterField label="Dates are" htmlFor={basisId}>
              <Select value={state.basis} onValueChange={(basis) => setState((current) => ({ ...current, basis: basis as DateBasis }))}>
                <SelectTrigger id={basisId} aria-label="Which date" className="text-left [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(DATE_BASES) as DateBasis[]).map((basis) => (
                    <SelectItem key={basis} value={basis}>{DATE_BASES[basis].label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </RpFilterField>
            <div className="flex items-end pb-2">
              <FilterSwitch label="List voided bills" checked={withVoided} onChange={setWithVoided} />
            </div>
          </>
        }
        moreCount={(state.preset === 'custom' ? 1 : 0) + (state.basis === 'billReceivedDate' ? 0 : 1) + (withVoided ? 1 : 0)}
        extraCount={state.preset === 'year' || state.preset === 'custom' ? 0 : 1}
        onClear={() => {
          setState({ preset: 'year', from: '', to: '', basis: 'billReceivedDate' });
          setWithVoided(false);
        }}
      />

      <RpStatStrip
        label="Bills received"
        figures={[
          { label: 'Bills received', value: currency(billed), note: counted(counts.length), accent: series.blue, info: 'The bill amounts entered, tax included, whether or not they are paid yet. Cancelled, waived and rejected payments are left out.' },
          { label: 'Tax on them', value: taxed.length ? currency(taxed.reduce((total, payment) => total + Number(payment.taxAmount || 0), 0)) : counts.length ? 'Not recorded' : currency(0), note: counts.length ? `Recorded on ${taxed.length} of ${counts.length}` : undefined, accent: series.orange, info: 'The tax entered on each bill. A bill with none entered is not counted as tax-free, only as not recorded.' },
          { label: 'Net payable', value: currency(sum(netOf)), accent: series.aqua, info: 'The bill less the TDS and other deductions recorded on it.' },
          { label: 'Paid', value: currency(sum((payment) => Number(payment.paidAmount || 0))), note: `On ${counted(paidBills.length)}`, accent: series.aqua },
          { label: 'Still owed', value: currency(owing.reduce((total, payment) => total + outstandingAmountOf(payment), 0)), note: `On ${counted(owing.length)}`, accent: series.orange },
          { label: 'Against estimate', value: `${overEstimate > 0 ? '+' : ''}${currency(overEstimate)}`, note: !estimated.length ? undefined : overEstimate > 0 ? 'Bills came in higher' : overEstimate < 0 ? 'Bills came in lower' : 'As expected', accent: series.muted, info: 'Bill amounts less the amounts expected before the bills came.' },
        ]}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <RpPanel title="By month" info={`Bill amounts, ${DATE_BASES[state.basis].label.toLowerCase()}.${monthsCut ? ` The latest ${MAX_CHART_MONTHS} months are drawn; Excel and the list have the rest.` : ''}`}>
          <MonthBars points={points} name="Bills received" empty="No bills in these dates." />
        </RpPanel>
        <RpPanel title="By category">
          <RpBarList rows={categories.slice(0, 7).map((group) => ({ name: group.name, value: group.amount, note: counted(group.count) }))} total={billed} empty="No bills in these dates." />
        </RpPanel>
      </div>

      <ReportTable
        title="Bills"
        noun="bill"
        info="Newest first. The totals under the list cover every bill it holds, not only the page shown."
        groups={groups}
        columns={shown}
        rowKey={(item) => item.id}
        rowHref={(item) => paymentHref(item.id)}
        actions={picker}
        resetKey={JSON.stringify([state, withVoided, scope.filters])}
        empty={received.length ? 'No bill matches these dates and filters.' : 'No bill has been received yet.'}
        notes={
          (undated.length > 0 && (range.from || range.to)) || voidedLeftOut.length ? (
            <>
              {undated.length > 0 && (range.from || range.to) && (
                <ReportNote
                  icon={CalendarOff}
                  action={state.basis !== 'dueDate' && <Button type="button" variant="link" size="sm" className="h-auto p-0 print:hidden" onClick={() => setState((current) => ({ ...current, basis: 'dueDate' }))}>Use the due date</Button>}
                >
                  {counted(undated.length)} without this date recorded, so not in this list.
                </ReportNote>
              )}
              {voidedLeftOut.length > 0 && (
                <ReportNote icon={Ban} action={<Button type="button" variant="link" size="sm" className="h-auto p-0 print:hidden" onClick={() => setWithVoided(true)}>List them</Button>}>
                  {counted(voidedLeftOut.length)} on cancelled, waived or rejected payments left out.
                </ReportNote>
              )}
            </>
          ) : withVoided && items.length > counts.length ? (
            <ReportNote icon={Info}>{counted(items.length - counts.length)} on cancelled, waived or rejected payments listed, but not counted in any total.</ReportNote>
          ) : undefined
        }
      />
    </ReportFrame>
  );
}
