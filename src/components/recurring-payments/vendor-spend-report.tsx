'use client';

/**
 * Vendor Spend & Ageing: for each vendor, what the period cost, and what is owed to them today.
 *
 * Those are two different questions, so they are measured differently: spend covers payments due in
 * the chosen period, while owed and overdue are the position today over every open payment, whatever
 * its date. Limiting the ageing to the period as well hid the oldest debts, the ones it is for.
 *
 * Payments store the vendor's name, not an id. `vendorResolver` finds the register's record by its
 * name now or an earlier one, so a renamed vendor is one row and not two.
 */

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ReceiptText } from 'lucide-react';
import Link from 'next/link';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, isOpenObligation, obligationAmountOf, outstandingAmountOf } from '@/lib/recurring-payments';
import { daysOverdue, formatDay, inrShort, isVoided, percentOf } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { Cut, NameLink, plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, moneyColumn, percentColumn, textColumn } from './reports/excel';
import { ALL, askedFor, OptionSelect, optionsOf, useReportScope } from './reports/filters';
import { usePaged } from './reports/paged';
import { inRange } from './reports/period';
import { PeriodFilter, useReportPeriod } from './reports/period-filter';
import { useVendors } from './reports/use-report-data';
import { vendorNameKey, vendorResolver } from './vendors/vendor-rules';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpFindings, RpMoreFilters, RpStatStrip, type RpFinding } from './rp-ui';
import { useObligations, useToday } from './use-rp-data';

const NO_VENDOR = 'Not recorded';

interface VendorRow {
  key: string;
  name: string;
  /** The register's record, when the name is, or was, in it. */
  vendorId?: string;
  vendorStatus: string;
  category: string;
  /** Due in the period. */
  count: number;
  amount: number;
  paid: number;
  /** Today, over every open payment. */
  owed: number;
  late30: number;
  late60: number;
  lateOver60: number;
  lateCount: number;
  oldestDays: number;
  lastPaid: string;
  /** The names its payments carry, all of them and those due in the period: a renamed vendor has several. */
  names: Set<string>;
  namesInPeriod: Set<string>;
}

function VendorSpendView() {
  const router = useRouter();
  const params = useSearchParams();
  const { rows: payments, loading, error } = useObligations();
  const vendors = useVendors();
  const { today } = useToday();
  const period = useReportPeriod(today, params);
  const scope = useReportScope(payments, params);
  const [search, setSearch] = useState(() => (params?.get('vendor') || '').trim());
  const [category, setCategory] = useState(() => askedFor(params, 'category'));
  const [showIdle, setShowIdle] = useState(false);
  const { range } = period;
  const { matches } = scope;
  const dueDates = useMemo(() => payments.map((payment) => payment.dueDate), [payments]);
  const categories = useMemo(() => optionsOf(payments.map((payment) => payment.category)), [payments]);

  const all = useMemo<VendorRow[]>(() => {
    const resolve = vendorResolver(vendors.rows);
    const rows = new Map<string, VendorRow>();
    const spendByCategory = new Map<string, Map<string, number>>();
    const rowFor = (rawName?: string, vendor = resolve(rawName)) => {
      const nameKey = vendorNameKey(rawName);
      const key = vendor ? `id:${vendor.id}` : `name:${nameKey}`;
      const known = rows.get(key);
      if (known) return known;
      const row: VendorRow = {
        key, name: vendor?.name || rawName?.trim() || NO_VENDOR, vendorId: vendor?.id,
        vendorStatus: !nameKey ? '' : vendor ? vendor.status || 'Active' : 'Not in the register',
        category: vendor?.category || '', count: 0, amount: 0, paid: 0, owed: 0, late30: 0, late60: 0, lateOver60: 0, lateCount: 0, oldestDays: 0, lastPaid: '', names: new Set(), namesInPeriod: new Set(),
      };
      rows.set(key, row);
      return row;
    };

    for (const payment of payments) {
      // Cancelled, waived and rejected payments were never owed: neither spend nor debt.
      if (isVoided(payment) || !matches(payment) || (category !== ALL && payment.category !== category)) continue;
      const row = rowFor(payment.vendorName);
      const name = payment.vendorName?.trim();
      if (name) row.names.add(name);
      if (inRange(payment.dueDate, range)) {
        if (name) row.namesInPeriod.add(name);
        row.count += 1;
        row.amount += obligationAmountOf(payment);
        row.paid += Number(payment.paidAmount || 0);
        const split = spendByCategory.get(row.key) ?? new Map<string, number>();
        split.set(payment.category || '', (split.get(payment.category || '') ?? 0) + obligationAmountOf(payment));
        spendByCategory.set(row.key, split);
      }
      if (payment.paymentDate && payment.paymentDate > row.lastPaid) row.lastPaid = payment.paymentDate;
      if (!isOpenObligation(payment)) continue;
      const owed = outstandingAmountOf(payment);
      const days = daysOverdue(payment, today);
      row.owed += owed;
      if (days > 0) {
        row.lateCount += 1;
        row.oldestDays = Math.max(row.oldestDays, days);
        if (days <= 30) row.late30 += owed;
        else if (days <= 60) row.late60 += owed;
        else row.lateOver60 += owed;
      }
    }
    // What the vendor is mostly paid for, rather than whichever payment happened to be read first.
    for (const [key, split] of spendByCategory) {
      const [top] = [...split].sort((a, b) => b[1] - a[1]);
      if (top?.[0]) rows.get(key)!.category = top[0];
    }
    // Vendors with nothing at all are only worth listing when no filter explains their absence.
    if (category === ALL) for (const vendor of vendors.rows) rowFor(vendor.name, vendor);
    return [...rows.values()].sort((a, b) => b.amount - a.amount || b.owed - a.owed || a.name.localeCompare(b.name));
  }, [payments, vendors.rows, matches, category, range, today]);

  const needle = search.toLowerCase();
  const isIdle = (row: VendorRow) => row.count === 0 && row.owed === 0;
  const found = all.filter((row) => !needle || [row.name, ...row.names].some((name) => name.toLowerCase().includes(needle)));
  const idle = found.filter(isIdle).length;
  const rows = showIdle ? found : found.filter((row) => !isIdle(row));

  const totals = rows.reduce(
    (sum, row) => ({
      count: sum.count + row.count, amount: sum.amount + row.amount, paid: sum.paid + row.paid, owed: sum.owed + row.owed,
      late30: sum.late30 + row.late30, late60: sum.late60 + row.late60, lateOver60: sum.lateOver60 + row.lateOver60, lateCount: sum.lateCount + row.lateCount,
    }),
    { count: 0, amount: 0, paid: 0, owed: 0, late30: 0, late60: 0, lateOver60: 0, lateCount: 0 },
  );
  // Shares are of every vendor that passes the filters, so searching for one does not make it 100%.
  const wholeAmount = all.reduce((sum, row) => sum + row.amount, 0);
  const share = (row: VendorRow) => percentOf(row.amount, wholeAmount);
  const late = totals.late30 + totals.late60 + totals.lateOver60;
  const spending = rows.filter((row) => row.count > 0);
  const topThree = all.slice(0, 3).reduce((sum, row) => sum + row.amount, 0);

  const resetKey = `${range.from}|${range.to}|${scope.project}|${scope.department}|${category}|${needle}|${showIdle}`;
  const { visible, pager } = usePaged(rows, resetKey);

  const missing = vendors.loading || vendors.error ? [] : rows.filter((row) => row.name !== NO_VENDOR && !row.vendorId && !isIdle(row));
  const inactive = rows.filter((row) => row.vendorStatus === 'Inactive' && row.owed > 0);
  const worst = rows.filter((row) => row.lateOver60 > 0).sort((a, b) => b.lateOver60 - a.lateOver60);
  const names = (list: VendorRow[]) => list.slice(0, 4).map((row) => row.name).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : '');
  const findings: RpFinding[] = [
    ...(worst.length ? [{ key: 'over60', tone: 'danger' as const, title: `${plural(worst.length, 'vendor')} unpaid for over 60 days`, detail: `${currency(totals.lateOver60)}: ${names(worst)}` }] : []),
    ...(inactive.length ? [{ key: 'inactive', tone: 'warning' as const, title: `${plural(inactive.length, 'inactive vendor')} still owed money`, detail: names(inactive) }] : []),
    ...(missing.length ? [{ key: 'missing', tone: 'warning' as const, title: `${plural(missing.length, 'vendor')} not in the vendor register`, detail: `${names(missing)}. Their bank and tax details are not recorded` }] : []),
  ];

  /**
   * This vendor's payments of the period in the payment register, under the same filters; all of
   * them when none was due in it. The register's vendor filter takes one name, so a vendor whose
   * payments carry several opens on its own page, whose payment list covers every name it has had.
   */
  const paymentsHref = (row: VendorRow) => {
    const inPeriod = row.namesInPeriod.size > 0;
    const names = inPeriod ? row.namesInPeriod : row.names;
    if (names.size > 1 && row.vendorId) return `/recurring-payments/vendors/${row.vendorId}?tab=payments`;
    const query = new URLSearchParams(names.size === 1 ? { vendor: [...names][0] } : { search: row.name });
    if (category !== ALL) query.set('category', category);
    if (scope.project !== ALL) query.set('project', scope.project);
    if (scope.department !== ALL) query.set('department', scope.department);
    if (inPeriod && range.from) query.set('from', range.from);
    if (inPeriod && range.to) query.set('to', range.to);
    return `/recurring-payments/payments?${query}`;
  };

  const sheets = (): ExcelSheet[] => [
    {
      name: 'Vendor spend and ageing',
      columns: [
        textColumn('Vendor', 'name', 34), textColumn('Main category', 'category', 24), textColumn('Register status', 'vendorStatus', 18), countColumn('Payments', 'count'),
        moneyColumn('Amount in period', 'amount', 18), percentColumn('Share', 'share'), moneyColumn('Paid in period', 'paid', 18), moneyColumn('Owed today', 'owed'),
        moneyColumn('Not late', 'notLate'), moneyColumn('1–30 days late', 'late30'), moneyColumn('31–60 days late', 'late60'), moneyColumn('Over 60 days late', 'lateOver60', 18),
        countColumn('Late payments', 'lateCount', 14), countColumn('Oldest (days late)', 'oldestDays', 18), dayColumn('Last paid', 'lastPaid'),
      ],
      rows: rows.map((row) => ({ ...row, share: share(row) ?? 0, notLate: row.owed - row.late30 - row.late60 - row.lateOver60, lastPaid: excelDay(row.lastPaid) })),
    },
  ];

  return (
    <ReportFrame id="vendor-spend" loading={loading || vendors.loading} error={error || vendors.error} sheets={error ? undefined : sheets} period={`${range.label} · ${scope.label}`}>
      <FilterBar
        className="print:hidden"
        search={{ value: search, onChange: setSearch, placeholder: 'Search vendor…', className: 'sm:w-48' }}
        activeCount={scope.activeCount + Number(period.changed) + Number(category !== ALL) + Number(showIdle)}
        onClear={() => {
          period.reset();
          scope.reset();
          setSearch('');
          setCategory(ALL);
          setShowIdle(false);
        }}
      >
        <PeriodFilter value={period.period} onChange={period.setPeriod} dates={dueDates} today={today} />
        <OptionSelect label="Category" value={category} onChange={setCategory} options={categories} allLabel="All categories" />
        <RpMoreFilters activeCount={scope.activeCount + Number(showIdle)}>
          <RpFilterField label="Project" htmlFor="vendor-spend-project">
            <OptionSelect id="vendor-spend-project" label="Project" value={scope.project} onChange={scope.setProject} options={scope.projectOptions} allLabel="All projects" />
          </RpFilterField>
          <RpFilterField label="Department" htmlFor="vendor-spend-department">
            <OptionSelect id="vendor-spend-department" label="Department" value={scope.department} onChange={scope.setDepartment} options={scope.departmentOptions} allLabel="All departments" />
          </RpFilterField>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch id="vendor-spend-idle" checked={showIdle} onCheckedChange={setShowIdle} />
            <Label htmlFor="vendor-spend-idle" className="text-sm font-normal">Show vendors with nothing due or owed{idle ? ` (${idle})` : ''}</Label>
          </div>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="Vendor totals"
        figures={[
          { label: 'Vendors', value: String(spending.length), note: `with payments, ${range.label}`, accent: '#64748b' },
          { label: 'Amount', value: currency(totals.amount), note: plural(totals.count, 'payment'), accent: '#2a78d6', info: 'Payments due in the period: the bill once received, the estimate before.' },
          { label: 'Paid', value: currency(totals.paid), accent: '#1baf7a', info: 'Money sent against those payments. Tax deducted and other deductions are not in it.' },
          { label: 'Owed today', value: currency(totals.owed), note: 'every open payment', accent: '#eb6834', info: 'What is left on every open payment, whatever its due date. The period filter does not change it.' },
          { label: 'Overdue today', value: currency(late), note: plural(totals.lateCount, 'payment'), accent: '#e11d48', alert: late > 0, info: 'The part of what is owed that is past its due date and grace.' },
          { label: 'Top 3 vendors', value: wholeAmount ? `${((topThree / wholeAmount) * 100).toFixed(0)}%` : '—', note: 'of the amount', accent: '#94a3b8' },
        ]}
      />

      {findings.length > 0 && <RpFindings findings={findings} empty="Nothing stands out." />}

      <TableCard
        title="Vendors"
        count={rows.length}
        total={found.length}
        noun="vendor"
        descriptionAs="info"
        description="Amount, share and paid are for payments due in the period. Owed and the days-late columns are the position today, over every open payment."
        footer={pager}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Vendor</TableHead>
              <TableHead className="text-right">Payments</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Share</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Owed today</TableHead>
              <TableHead className="text-right">1–30 late</TableHead>
              <TableHead className="text-right">31–60 late</TableHead>
              <TableHead className="text-right">60+ late</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Payments</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row) => {
              const percent = share(row);
              return (
                <TableRow key={row.key} className={row.vendorId ? 'cursor-pointer' : undefined} onClick={row.vendorId ? () => router.push(`/recurring-payments/vendors/${row.vendorId}`) : undefined}>
                  <TableCell className={RP_PIN_START}>
                    {row.vendorId ? <NameLink href={`/recurring-payments/vendors/${row.vendorId}`} name={row.name} /> : <Cut text={row.name} className="max-w-[13rem] font-medium" />}
                  </TableCell>
                  <TableCell className="text-right">{row.count || '—'}</TableCell>
                  <TableCell className="text-right">{row.count ? currency(row.amount) : '—'}</TableCell>
                  <TableCell className="text-right">{!row.count || percent === null ? '—' : percent > 0 && percent < 0.1 ? '<0.1%' : `${percent.toFixed(1)}%`}</TableCell>
                  <TableCell className="text-right">{row.count ? currency(row.paid) : '—'}</TableCell>
                  <TableCell className="text-right font-medium">{row.owed ? currency(row.owed) : '—'}</TableCell>
                  <TableCell className="text-right">{row.late30 ? currency(row.late30) : '—'}</TableCell>
                  <TableCell className="text-right">{row.late60 ? currency(row.late60) : '—'}</TableCell>
                  <TableCell className={row.lateOver60 ? 'text-right font-medium text-rose-700' : 'text-right'}>{row.lateOver60 ? currency(row.lateOver60) : '—'}</TableCell>
                  <TableCell className={RP_PIN_END}>
                    {row.names.size > 0 && (
                      <Button asChild variant="ghost" size="icon" className="h-8 w-8 print:hidden">
                        <Link href={paymentsHref(row)} aria-label={`Payments of ${row.name}`} title={`Payments of ${row.name}`} onClick={(event) => event.stopPropagation()}>
                          <ReceiptText className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {!rows.length && <TableEmpty colSpan={10}>No vendor has payments for these filters.</TableEmpty>}
          </TableBody>
          {rows.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="text-right">{totals.count}</TableCell>
                <TableCell className="text-right">{currency(totals.amount)}</TableCell>
                <TableCell className="text-right">{wholeAmount ? `${((totals.amount / wholeAmount) * 100).toFixed(0)}%` : '—'}</TableCell>
                <TableCell className="text-right">{currency(totals.paid)}</TableCell>
                <TableCell className="text-right">{currency(totals.owed)}</TableCell>
                <TableCell className="text-right">{currency(totals.late30)}</TableCell>
                <TableCell className="text-right">{currency(totals.late60)}</TableCell>
                <TableCell className="text-right">{currency(totals.lateOver60)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>
      <p className="hidden text-xs text-muted-foreground print:block">Owed and days late as at {formatDay(today)}. {inrShort(late)} overdue in all.</p>
    </ReportFrame>
  );
}

/** Next needs the boundary around a component that reads the query string, or the build fails. */
export default function VendorSpendReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <VendorSpendView />
    </Suspense>
  );
}
