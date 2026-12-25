'use client';

/**
 * TDS & GST Register: every instalment paid, with the tax recorded on it and what the bill and the
 * vendor's record say. Nothing here is worked out from a rate: only what was entered is shown — for a
 * payment made through Expenses, in Daily Requisition's GST & TDS check.
 */

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { SettingsNotice } from '@/components/settings/settings-ui';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { currency } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, financialYearRange, financialYearsOf, formatDay } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { useExpenseAccess, VoucherNo } from './register/expense-links';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpMoreFilters, RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { plural } from './settings/settings-summary';
import { useInstalments, useMasterTaxFlags, useVendorRecords } from './settings/use-organization-docs';
import { billCount, billTotal, buildTaxRows, groupTaxRows, tdsQuarters, type TaxGroup, type TaxRow } from './tax-register-rows';
import { useObligations, useToday } from './use-rp-data';

const PATH = '/recurring-payments/reports/tax-register';
const PAGE_SIZE = 50;
const NOT_RECORDED = 'Not recorded';
const MONEY = '#,##0.00';

const SHOW = {
  all: { label: 'Every payment', test: () => true },
  tds: { label: 'With TDS', test: (row: TaxRow) => row.tds > 0 },
  gst: { label: 'With GST', test: (row: TaxRow) => row.gst > 0 },
  'no-tds': { label: 'TDS applies, none taken', test: (row: TaxRow) => row.noTds },
  'no-pan': { label: 'PAN not recorded', test: (row: TaxRow) => row.noPan },
  'no-gstin': { label: 'GSTIN not recorded', test: (row: TaxRow) => row.noGstin },
} as const satisfies Record<string, { label: string; test: (row: TaxRow) => boolean }>;
type Show = keyof typeof SHOW;

const VIEWS = { payments: 'Payments', vendors: 'By vendor', months: 'By month' } as const;
type View = keyof typeof VIEWS;

const uniqueNames = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));

function TaxRegister() {
  const router = useRouter();
  const params = useSearchParams();
  const series = useRpSeries();
  const { today } = useToday();
  const instalments = useInstalments();
  const payments = useObligations();
  const masters = useMasterTaxFlags();
  const vendors = useVendorRecords();
  const [year, setYear] = useState(() => financialYearOf(today));
  const [period, setPeriod] = useState('year');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [project, setProject] = useState('all');
  const [view, setView] = useState<View>('payments');
  const [page, setPage] = useState(1);

  const asked = params?.get('show') ?? 'all';
  const show: Show = asked in SHOW ? (asked as Show) : 'all';
  const showHref = (key: Show) => (key === 'all' ? PATH : `${PATH}?show=${key}`);

  const all = useMemo(
    () => buildTaxRows({ instalments: instalments.rows, payments: payments.all, masters: masters.rows, vendors: vendors.rows }),
    [instalments.rows, masters.rows, payments.all, vendors.rows],
  );
  const years = useMemo(() => financialYearsOf(all.map((row) => ({ dueDate: row.paymentDate })), today), [all, today]);
  const months = financialYearMonths(year);
  const quarters = tdsQuarters(year);
  const quarter = quarters.find((item) => item.key === period);
  const month = months.find((item) => item.key === period);
  const periodName = quarter?.label ?? month?.label ?? 'whole year';

  const inPeriod = useMemo(() => {
    const range = tdsQuarters(year).find((item) => item.key === period) ?? financialYearRange(year);
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const byMonth = /^\d{4}-\d{2}$/.test(period);
    return all.filter((row) => {
      if (byMonth ? !row.paymentDate.startsWith(period) : row.paymentDate < range.from || row.paymentDate > range.to) return false;
      if (category !== 'all' && row.category !== category) return false;
      if (project !== 'all' && row.projectName !== project) return false;
      const text = `${row.vendorName} ${row.title} ${row.billNumber} ${row.pan} ${row.gstin} ${row.reference} ${row.voucherNo}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [all, category, period, project, search, year]);
  const rows = useMemo(() => inPeriod.filter(SHOW[show].test), [inPeriod, show]);
  const undated = useMemo(() => all.filter((row) => !row.paymentDate).length, [all]);

  const byVendor = useMemo(() => groupTaxRows(rows, (row) => row.vendorName || NOT_RECORDED).sort((a, b) => b.tds + b.gst - (a.tds + a.gst) || b.paid - a.paid), [rows]);
  const byMonth = useMemo(() => groupTaxRows(rows, (row) => row.paymentDate.slice(0, 7)).sort((a, b) => a.name.localeCompare(b.name)), [rows]);
  const vendorOf = useMemo(() => new Map(rows.map((row) => [row.vendorName || NOT_RECORDED, row])), [rows]);
  const monthName = (key: string) => months.find((item) => item.key === key)?.label ?? key;

  const sum = (key: 'gst' | 'tds' | 'paid', from: readonly TaxRow[] = rows) => from.reduce((total, row) => total + row[key], 0);
  const matching = (key: Show) => inPeriod.filter(SHOW[key].test);
  const vendorCount = (from: readonly TaxRow[]) => new Set(from.map((row) => row.vendorName)).size;
  const figures: RpFigure[] = [
    { label: 'Paid', accent: series.blue, value: currency(sum('paid', inPeriod)), note: plural(inPeriod.length, 'payment'), href: showHref('all') },
    { label: 'TDS taken', accent: series.orange, value: currency(sum('tds', inPeriod)), note: plural(matching('tds').length, 'payment'), href: showHref('tds') },
    { label: 'GST', accent: series.aqua, value: currency(sum('gst', inPeriod)), note: plural(matching('gst').length, 'payment'), href: showHref('gst'), info: 'As recorded with each payment; for one made through Expenses, as checked in Daily Requisition, on its first voucher. A manual bill that states its tax, with none entered on its payments, is counted once, on its first payment.' },
    { label: 'No TDS taken', accent: series.muted, value: billCount(matching('no-tds')), note: 'bills it applies to', href: showHref('no-tds'), alert: matching('no-tds').length > 0, info: 'Bills whose master is marked “TDS applies”, or that carry a TDS amount themselves, where no payment took any.' },
    { label: 'No PAN', accent: series.muted, value: vendorCount(matching('no-pan')), note: 'vendors with TDS', href: showHref('no-pan'), alert: matching('no-pan').length > 0, info: 'Vendors with TDS taken or applying and no PAN on their record, or no record under that name.' },
    { label: 'No GSTIN', accent: series.muted, value: vendorCount(matching('no-gstin')), note: 'vendors with GST', href: showHref('no-gstin'), alert: matching('no-gstin').length > 0, info: 'Vendors with GST recorded or applying and no GSTIN on their record, or no record under that name.' },
  ];

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const change = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const setShow = (key: Show) => change(() => router.replace(showHref(key), { scroll: false }));
  const clear = () => {
    change(() => {
      setYear(financialYearOf(today));
      setPeriod('year');
      setSearch('');
      setCategory('all');
      setProject('all');
    });
    if (show !== 'all') router.replace(PATH, { scroll: false });
  };
  const more = Number(category !== 'all') + Number(project !== 'all');
  const activeCount = more + Number(year !== financialYearOf(today)) + Number(period !== 'year') + Number(show !== 'all');

  const sheets = (): ExcelSheet[] => [
    {
      name: 'Register',
      columns: [
        { header: 'Payment date', key: 'paymentDate', width: 14 },
        { header: 'Vendor', key: 'vendorName', width: 30 },
        { header: 'PAN', key: 'pan', width: 14 },
        { header: 'GSTIN', key: 'gstin', width: 18 },
        { header: 'Payment', key: 'title', width: 36 },
        { header: 'Category', key: 'category', width: 20 },
        { header: 'Project', key: 'projectName', width: 24 },
        { header: 'Bill number', key: 'billNumber', width: 18 },
        { header: 'Bill date', key: 'billDate', width: 14 },
        { header: 'Bill amount', key: 'billAmount', width: 16, numFmt: MONEY },
        { header: 'Taxable value', key: 'taxable', width: 16, numFmt: MONEY },
        { header: 'GST', key: 'gst', width: 14, numFmt: MONEY },
        { header: 'TDS', key: 'tds', width: 14, numFmt: MONEY },
        { header: 'Net paid', key: 'paid', width: 16, numFmt: MONEY },
        { header: 'Voucher', key: 'voucherNo', width: 18 },
        { header: 'Reference', key: 'reference', width: 22 },
        { header: 'To check', key: 'check', width: 44 },
      ],
      rows: rows.map((row) => ({
        ...row,
        paymentDate: formatDay(row.paymentDate),
        vendorName: row.vendorName || NOT_RECORDED,
        pan: row.pan || NOT_RECORDED,
        gstin: row.gstin || NOT_RECORDED,
        billNumber: row.billNumber || NOT_RECORDED,
        billDate: row.billDate ? formatDay(row.billDate) : NOT_RECORDED,
        billAmount: row.billAmount ?? NOT_RECORDED,
        taxable: row.taxable ?? NOT_RECORDED,
        reference: row.reference || (row.voucherNo ? 'UTR not entered yet' : ''),
        check: checksOf(row).join('; '),
      })),
    },
    {
      name: 'By vendor',
      columns: [{ header: 'Vendor', key: 'name', width: 30 }, { header: 'PAN', key: 'pan', width: 14 }, { header: 'GSTIN', key: 'gstin', width: 18 }, ...GROUP_COLUMNS],
      rows: byVendor.map((group) => ({ ...group, pan: vendorOf.get(group.name)?.pan || NOT_RECORDED, gstin: vendorOf.get(group.name)?.gstin || NOT_RECORDED })),
    },
    { name: 'By month', columns: [{ header: 'Month', key: 'name', width: 14 }, ...GROUP_COLUMNS], rows: byMonth.map((group) => ({ ...group, name: monthName(group.name) })) },
  ];

  return (
    <ReportFrame
      id="tax-register"
      loading={instalments.loading || payments.loading || masters.loading || vendors.loading}
      error={instalments.error || payments.error || masters.error || vendors.error}
      sheets={sheets}
      period={`FY ${year}, ${periodName}. ${SHOW[show].label}${category !== 'all' ? `. ${category}` : ''}${project !== 'all' ? `. ${project}` : ''}`}
    >
      <RpStatStrip label="Tax in this period" figures={figures} />
      {undated > 0 && <SettingsNotice tone="warning">{plural(undated, 'payment')} with no payment date {undated === 1 ? 'is' : 'are'} in no period and not shown.</SettingsNotice>}
      <FilterBar
        className="print:hidden"
        search={{ value: search, onChange: (value) => change(() => setSearch(value)), placeholder: 'Search vendor, bill, PAN', className: 'sm:w-56' }}
        activeCount={activeCount}
        onClear={clear}
      >
        <Select value={year} onValueChange={(value) => change(() => { setYear(value); if (period.includes('-')) setPeriod('year'); })}>
          <SelectTrigger aria-label="Financial year"><SelectValue /></SelectTrigger>
          <SelectContent>{years.map((item) => <SelectItem key={item} value={item}>FY {item}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={period} onValueChange={(value) => change(() => setPeriod(value))}>
          <SelectTrigger aria-label="Quarter or month"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="year">Whole year</SelectItem>
            <SelectGroup>
              <SelectLabel>TDS quarter</SelectLabel>
              {quarters.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>Month</SelectLabel>
              {months.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select value={show} onValueChange={(value) => setShow(value as Show)}>
          <SelectTrigger aria-label="Which payments"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(SHOW) as Show[]).map((key) => <SelectItem key={key} value={key}>{SHOW[key].label}</SelectItem>)}</SelectContent>
        </Select>
        <RpMoreFilters activeCount={more}>
          <RpFilterField label="Category" htmlFor="tax-category">
            <Select value={category} onValueChange={(value) => change(() => setCategory(value))}>
              <SelectTrigger id="tax-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {uniqueNames(all.map((row) => row.category)).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpFilterField>
          <RpFilterField label="Project" htmlFor="tax-project">
            <Select value={project} onValueChange={(value) => change(() => setProject(value))}>
              <SelectTrigger id="tax-project"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {uniqueNames(all.map((row) => row.projectName)).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <TableCard
        title={SHOW[show].label}
        count={rows.length}
        noun="payment"
        descriptionAs="info"
        description={
          <>
            <p>One row for each payment made; a bill paid in parts has several. Totals count each bill once.</p>
            <p className="mt-1.5">The taxable value is the bill less its GST. It is shown only where the GST of the whole bill was entered.</p>
            <p className="mt-1.5">PAN and GSTIN come from the vendor with the same name.</p>
          </>
        }
        actions={
          <Tabs value={view} onValueChange={(value) => setView(value as View)}>
            <TabsList>{(Object.keys(VIEWS) as View[]).map((key) => <TabsTrigger key={key} value={key}>{VIEWS[key]}</TabsTrigger>)}</TabsList>
          </Tabs>
        }
        footer={view === 'payments' && rows.length > PAGE_SIZE ? <Pager page={current} pages={pages} total={rows.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        {view === 'payments' ? (
          <RegisterTable rows={rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)} all={rows} />
        ) : view === 'vendors' ? (
          <GroupTable groups={byVendor} heading="Vendor" nameOf={(name) => name} vendorOf={(name) => vendorOf.get(name)} />
        ) : (
          <GroupTable groups={byMonth} heading="Month" nameOf={monthName} />
        )}
      </TableCard>
    </ReportFrame>
  );
}

const GROUP_COLUMNS = [
  { header: 'Payments', key: 'payments', width: 12 },
  { header: 'GST', key: 'gst', width: 16, numFmt: MONEY },
  { header: 'TDS', key: 'tds', width: 16, numFmt: MONEY },
  { header: 'Net paid', key: 'paid', width: 18, numFmt: MONEY },
];

/** What is wrong with a row, in words: the flags are never colour alone. */
const checksOf = (row: TaxRow) => [
  ...(row.noTds ? ['TDS applies, none taken'] : []),
  ...(row.noPan ? ['PAN not recorded'] : []),
  ...(row.noGstin ? ['GSTIN not recorded'] : []),
];

const Muted = ({ children }: { children: string }) => <span className="text-muted-foreground">{children}</span>;
const money = (value: number | null) => (value === null ? <Muted>{NOT_RECORDED}</Muted> : currency(value));

function RegisterTable({ rows, all }: { rows: TaxRow[]; all: TaxRow[] }) {
  const router = useRouter();
  const access = useExpenseAccess();
  const bills = billCount(all);
  const billsKnown = billCount(all.filter((row) => row.taxable !== null));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={RP_PIN_START_HEAD}>Vendor</TableHead>
          <TableHead>Paid on</TableHead>
          <TableHead>Bill number</TableHead>
          <TableHead className="text-right">Bill amount</TableHead>
          <TableHead className="text-right">Taxable value</TableHead>
          <TableHead className="text-right">GST</TableHead>
          <TableHead className="text-right">TDS</TableHead>
          <TableHead className="text-right">Net paid</TableHead>
          <TableHead>To check</TableHead>
          <TableHead>Voucher</TableHead>
          <TableHead>PAN</TableHead>
          <TableHead>GSTIN</TableHead>
          <TableHead>Bill date</TableHead>
          <TableHead>Payment</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const href = `/recurring-payments/payments/${encodeURIComponent(row.paymentId)}`;
          const checks = checksOf(row).join(', ');
          return (
            <TableRow key={row.id} className="cursor-pointer" onClick={() => router.push(href)}>
              <TableCell className={`${RP_PIN_START} max-w-[13rem] truncate font-medium`} title={row.vendorName || undefined}>
                <Link href={href} className="hover:underline" onClick={(event) => event.stopPropagation()}>{row.vendorName || NOT_RECORDED}</Link>
              </TableCell>
              <TableCell className="whitespace-nowrap">{formatDay(row.paymentDate)}</TableCell>
              <TableCell className="max-w-[9rem] truncate" title={row.billNumber || undefined}>{row.billNumber || <Muted>{NOT_RECORDED}</Muted>}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{money(row.billAmount)}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{money(row.taxable)}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(row.gst)}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(row.tds)}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{currency(row.paid)}</TableCell>
              <TableCell className="max-w-[12rem] truncate text-amber-800" title={checks || undefined}>{checks || <Muted>—</Muted>}</TableCell>
              <TableCell className="whitespace-nowrap">{row.voucherNo ? <VoucherNo voucherNo={row.voucherNo} bankPaymentId={row.bankPaymentId} access={access} /> : <Muted>—</Muted>}</TableCell>
              <TableCell className="whitespace-nowrap">{row.pan || <Muted>{NOT_RECORDED}</Muted>}</TableCell>
              <TableCell className="whitespace-nowrap">{row.gstin || <Muted>{NOT_RECORDED}</Muted>}</TableCell>
              <TableCell className="whitespace-nowrap">{row.billDate ? formatDay(row.billDate) : <Muted>{NOT_RECORDED}</Muted>}</TableCell>
              <TableCell className="max-w-[14rem] truncate" title={row.title || undefined}>{row.title || <Muted>{NOT_RECORDED}</Muted>}</TableCell>
            </TableRow>
          );
        })}
        {!rows.length && <TableEmpty colSpan={14}>No payment matches. Try another period or clear the filters.</TableEmpty>}
      </TableBody>
      {all.length > 0 && (
        <TableFooter>
          <TableRow>
            <TableCell className={RP_PIN_START}>Total</TableCell>
            <TableCell colSpan={2} className="whitespace-nowrap">{plural(bills, 'bill')}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(billTotal(all, 'billAmount'))}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{billsKnown ? currency(billTotal(all, 'taxable')) : '—'}
              {billsKnown > 0 && billsKnown < bills && <span className="block text-xs font-normal">{billsKnown} of {plural(bills, 'bill')}</span>}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(all.reduce((sum, row) => sum + row.gst, 0))}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(all.reduce((sum, row) => sum + row.tds, 0))}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(all.reduce((sum, row) => sum + row.paid, 0))}</TableCell>
            <TableCell colSpan={6} />
          </TableRow>
        </TableFooter>
      )}
    </Table>
  );
}

function GroupTable({ groups, heading, nameOf, vendorOf }: { groups: TaxGroup[]; heading: string; nameOf: (name: string) => string; vendorOf?: (name: string) => TaxRow | undefined }) {
  const total = (key: 'payments' | 'gst' | 'tds' | 'paid') => groups.reduce((sum, group) => sum + group[key], 0);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={RP_PIN_START_HEAD}>{heading}</TableHead>
          {vendorOf && <TableHead>PAN</TableHead>}
          {vendorOf && <TableHead>GSTIN</TableHead>}
          <TableHead className="text-right">Payments</TableHead>
          <TableHead className="text-right">GST</TableHead>
          <TableHead className="text-right">TDS</TableHead>
          <TableHead className="text-right">Net paid</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map((group) => {
          const vendor = vendorOf?.(group.name);
          return (
            <TableRow key={group.name}>
              <TableCell className={`${RP_PIN_START} max-w-[18rem] truncate font-medium`} title={nameOf(group.name)}>
                {vendor?.vendorId ? <Link href={`/recurring-payments/vendors/${encodeURIComponent(vendor.vendorId)}`} className="hover:underline">{group.name}</Link> : nameOf(group.name)}
              </TableCell>
              {vendorOf && <TableCell className="whitespace-nowrap">{vendor?.pan || <Muted>{NOT_RECORDED}</Muted>}</TableCell>}
              {vendorOf && <TableCell className="whitespace-nowrap">{vendor?.gstin || <Muted>{NOT_RECORDED}</Muted>}</TableCell>}
              <TableCell className="text-right tabular-nums">{group.payments}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(group.gst)}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(group.tds)}</TableCell>
              <TableCell className="text-right font-medium tabular-nums">{currency(group.paid)}</TableCell>
            </TableRow>
          );
        })}
        {!groups.length && <TableEmpty colSpan={vendorOf ? 7 : 5}>No payment matches. Try another period or clear the filters.</TableEmpty>}
      </TableBody>
      {groups.length > 0 && (
        <TableFooter>
          <TableRow>
            <TableCell className={RP_PIN_START}>Total</TableCell>
            {vendorOf && <TableCell colSpan={2} />}
            <TableCell className="text-right tabular-nums">{total('payments')}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(total('gst'))}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(total('tds'))}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(total('paid'))}</TableCell>
          </TableRow>
        </TableFooter>
      )}
    </Table>
  );
}

/** Next needs a Suspense boundary around whatever reads the query string. */
export default function TaxRegisterReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <TaxRegister />
    </Suspense>
  );
}
