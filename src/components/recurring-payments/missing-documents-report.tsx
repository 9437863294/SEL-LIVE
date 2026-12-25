'use client';

/** Missing Documents: bills with no paper behind them, and payments with no reference or proof. */

import { cn } from '@/lib/utils';
import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, matchesScopeFilter, obligationAmountOf } from '@/lib/recurring-payments';
import { financialYearOf, financialYearsOf, formatDay } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { daysMissing, MISSING_KINDS, missingFrom, missingSince, type MissingKind } from './missing-documents-rows';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { RP_PIN_START, RP_PIN_START_HEAD, RpBarList, RpFilterField, RpMoreFilters, RpPanel, RpStatStrip, useRpSeries, type RpFigure, RP_TITLE } from './rp-ui';
import { useStaff } from './settings/people';
import { plural } from './settings/settings-summary';
import { useCategoryRecords, useInstalments, type RpInstalment } from './settings/use-organization-docs';
import { useGlobalScopes } from './use-global-scopes';
import { useObligations, useRpSettings, useToday, type ObligationRow } from './use-rp-data';

const PATH = '/recurring-payments/reports/missing-documents';
const PAGE_SIZE = 50;
const DEFAULTS = { search: '', year: 'all', project: 'all', department: 'all', category: 'all', owner: 'all' };
type Filters = typeof DEFAULTS;

interface MissingRow {
  payment: ObligationRow;
  kinds: MissingKind[];
  owner: string;
  since: string;
  days: number | null;
}

const labelOf = (kind: MissingKind) => MISSING_KINDS.find((item) => item.key === kind)!.label;
const missingText = (kinds: readonly MissingKind[]) => kinds.map((kind, index) => (index ? labelOf(kind).replace(/^No /, 'no ') : labelOf(kind))).join(', ');

function MissingDocuments() {
  const router = useRouter();
  const params = useSearchParams();
  const series = useRpSeries();
  const staff = useStaff();
  const { today } = useToday();
  const payments = useObligations();
  const instalments = useInstalments();
  const categories = useCategoryRecords();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { projects, departments } = useGlobalScopes();
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  const [page, setPage] = useState(1);

  const asked = params?.get('missing');
  const kind = MISSING_KINDS.find((item) => item.key === asked)?.key ?? null;
  const kindHref = (key: MissingKind | null) => (key ? `${PATH}?missing=${key}` : PATH);
  const referenceRequired = settings.controls.requireTransactionReference;

  const all = useMemo<MissingRow[]>(() => {
    const byPayment = new Map<string, RpInstalment[]>();
    for (const item of instalments.rows) byPayment.set(item.paymentId, [...(byPayment.get(item.paymentId) ?? []), item]);
    const rules = new Map(categories.rows.map((item) => [(item.name || '').trim().toLowerCase(), item]));
    return payments.rows.flatMap((payment) => {
      // Asked for unless the category says otherwise: that is how the category form shows both switches,
      // and a category with no record of its own is a built-in one.
      const category = rules.get((payment.category || '').trim().toLowerCase());
      const kinds = missingFrom({ ...payment, status: payment.rawStatus }, byPayment.get(payment.id) ?? [], {
        billRequired: category?.billRequired !== false,
        proofRequired: category?.paymentProofRequired !== false,
        // Without the instalments it cannot be told which were paid in cash.
        referenceRequired: referenceRequired && !instalments.error,
      });
      if (!kinds.length) return [];
      const since = missingSince(payment, kinds);
      return [{ payment, kinds, owner: payment.assignedTo ? staff.nameOf(payment.assignedTo) : 'No owner', since, days: daysMissing(since, today) }];
    });
  }, [categories.rows, instalments.error, instalments.rows, payments.rows, referenceRequired, staff, today]);

  const projectEntries = useMemo(() => projects.map((item) => ({ id: item.id, name: item.projectName })), [projects]);
  const filtered = useMemo(() => {
    const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return all
      .filter(({ payment, owner }) => {
        if (filters.year !== 'all' && (!payment.dueDate || financialYearOf(payment.dueDate) !== filters.year)) return false;
        if (!matchesScopeFilter(filters.project, { id: payment.projectId, name: payment.projectName }, projectEntries)) return false;
        if (!matchesScopeFilter(filters.department, { id: payment.departmentId, name: payment.department }, departments)) return false;
        if (filters.category !== 'all' && payment.category !== filters.category) return false;
        if (filters.owner !== 'all' && owner !== filters.owner) return false;
        const text = `${payment.title} ${payment.vendorName} ${payment.billNumber || ''} ${owner}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || a.payment.title.localeCompare(b.payment.title));
  }, [all, departments, filters, projectEntries]);
  const rows = useMemo(() => (kind ? filtered.filter((row) => row.kinds.includes(kind)) : filtered), [filtered, kind]);

  const byOwner = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.owner, (counts.get(row.owner) ?? 0) + 1);
    return [...counts].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  }, [rows]);

  const accents: Record<MissingKind, string> = { 'bill-document': series.blue, 'bill-number': series.blue, 'bill-date': series.blue, reference: series.orange, proof: series.orange };
  const figures: RpFigure[] = [
    { label: 'To complete', accent: series.muted, value: filtered.length.toLocaleString('en-IN'), href: kindHref(null), info: 'Payments with at least one thing missing. One payment can be counted under several of the other figures.' },
    ...MISSING_KINDS.map((item) => {
      const notAsked = item.key === 'reference' && !referenceRequired;
      return {
        label: item.label,
        accent: accents[item.key],
        value: notAsked ? 'Not asked for' : filtered.filter((row) => row.kinds.includes(item.key)).length.toLocaleString('en-IN'),
        note: kind === item.key ? 'Shown below' : undefined,
        href: kindHref(item.key),
        info: notAsked ? 'Organisation controls does not ask for a transaction reference.' : item.info,
      };
    }),
  ];

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const set = (patch: Partial<Filters>) => {
    setFilters((now) => ({ ...now, ...patch }));
    setPage(1);
  };
  const setKind = (key: MissingKind | null) => {
    setPage(1);
    router.replace(kindHref(key), { scroll: false });
  };
  const more = (['department', 'category', 'owner'] as const).filter((key) => filters[key] !== 'all').length;
  const activeCount = more + Number(filters.year !== 'all') + Number(filters.project !== 'all') + Number(kind !== null);
  const names = (pick: (row: MissingRow) => string | undefined) => [...new Set(all.map(pick).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));
  // Only the scopes that have something missing, by the name they carry now.
  const usedProjects = projectEntries.filter((entry) => all.some(({ payment }) => matchesScopeFilter(entry.id, { id: payment.projectId, name: payment.projectName }, projectEntries)));
  const usedDepartments = departments.filter((entry) => all.some(({ payment }) => matchesScopeFilter(entry.id, { id: payment.departmentId, name: payment.department }, departments)));

  const sheets = (): ExcelSheet[] => [
    {
      name: 'Missing documents',
      columns: [
        { header: 'Payment', key: 'title', width: 38 },
        { header: 'Vendor', key: 'vendor', width: 28 },
        { header: 'Category', key: 'category', width: 20 },
        { header: 'Project', key: 'project', width: 24 },
        { header: 'Department', key: 'department', width: 20 },
        { header: 'Owner', key: 'owner', width: 24 },
        { header: 'Due date', key: 'due', width: 14 },
        { header: 'Amount', key: 'amount', width: 16, numFmt: '#,##0.00' },
        { header: 'Status', key: 'status', width: 18 },
        ...MISSING_KINDS.map((item) => ({ header: item.label, key: item.key, width: 18 })),
        { header: 'Since', key: 'since', width: 14 },
        { header: 'Days', key: 'days', width: 10 },
      ],
      rows: rows.map(({ payment, kinds, owner, since, days }) => ({
        title: payment.title,
        vendor: payment.vendorName || 'Not recorded',
        category: payment.category || '',
        project: payment.projectName || '',
        department: payment.department || '',
        owner,
        due: formatDay(payment.dueDate),
        amount: obligationAmountOf(payment),
        status: payment.rawStatus,
        ...Object.fromEntries(MISSING_KINDS.map((item) => [item.key, kinds.includes(item.key) ? 'Missing' : ''])),
        since: since ? formatDay(since) : 'Not recorded',
        days: days ?? '',
      })),
    },
    { name: 'By owner', columns: [{ header: 'Owner', key: 'name', width: 30 }, { header: 'Payments', key: 'value', width: 12 }], rows: byOwner.map((row) => ({ ...row })) },
  ];

  return (
    <ReportFrame
      id="missing-documents"
      loading={payments.loading || instalments.loading || categories.loading || settingsLoading}
      error={payments.error || instalments.error || categories.error}
      sheets={sheets}
      period={`${filters.year === 'all' ? 'All years' : `FY ${filters.year}`}. ${kind ? labelOf(kind) : 'Everything missing'}`}
    >
      <RpStatStrip label="What is missing" figures={figures} />
      <FilterBar
        className="print:hidden"
        search={{ value: filters.search, onChange: (search) => set({ search }), placeholder: 'Search payment, vendor, owner', className: 'sm:w-60' }}
        activeCount={activeCount}
        onClear={() => {
          setFilters(DEFAULTS);
          setKind(null);
        }}
      >
        <Select value={filters.year} onValueChange={(year) => set({ year })}>
          <SelectTrigger aria-label="Financial year of the due date"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {financialYearsOf(all.map((row) => row.payment), today).map((year) => <SelectItem key={year} value={year}>FY {year}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filters.project} onValueChange={(project) => set({ project })}>
          <SelectTrigger aria-label="Project"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {usedProjects.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={kind ?? 'all'} onValueChange={(value) => setKind(value === 'all' ? null : (value as MissingKind))}>
          <SelectTrigger aria-label="What is missing"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Anything missing</SelectItem>
            {MISSING_KINDS.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <RpMoreFilters activeCount={more}>
          <RpFilterField label="Department" htmlFor="missing-department">
            <Select value={filters.department} onValueChange={(department) => set({ department })}>
              <SelectTrigger id="missing-department"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                {usedDepartments.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpFilterField>
          <RpFilterField label="Category" htmlFor="missing-category">
            <Select value={filters.category} onValueChange={(category) => set({ category })}>
              <SelectTrigger id="missing-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {names((row) => row.payment.category).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpFilterField>
          <RpFilterField label="Owner" htmlFor="missing-owner">
            <Select value={filters.owner} onValueChange={(owner) => set({ owner })}>
              <SelectTrigger id="missing-owner"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every owner</SelectItem>
                {names((row) => row.owner).map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <TableCard
        title={kind ? labelOf(kind) : 'Payments to complete'}
        count={rows.length}
        noun="payment"
        descriptionAs="info"
        description={
          <>
            <p>A bill, its number and its date are asked for once the bill has come in, and only in categories marked “Bill required”.</p>
            <p className="mt-1.5">Proof is asked for once something is paid, and only in categories marked “Payment proof required”; a bank voucher is proof, so only payments once recorded here by hand can lack it. A reference is asked for unless the payment was in cash{referenceRequired ? '' : '; Organisation controls has this switched off'}.</p>
            <p className="mt-1.5">Cancelled, waived and rejected payments are left out.</p>
          </>
        }
        footer={rows.length > PAGE_SIZE ? <Pager page={current} pages={pages} total={rows.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>Missing</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Due date</TableHead>
              <TableHead className="text-right">Days since</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Department</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(({ payment, kinds, owner, since, days }) => {
              const href = `/recurring-payments/payments/${encodeURIComponent(payment.id)}`;
              return (
                <TableRow key={payment.id} className="cursor-pointer" onClick={() => router.push(href)}>
                  <TableCell className={RP_PIN_START}>
                    <Link href={href} title={payment.title} className={cn(RP_TITLE, 'hover:underline')} onClick={(event) => event.stopPropagation()}>{payment.title}</Link>
                  </TableCell>
                  <TableCell className="min-w-[9rem] max-w-[12rem] whitespace-normal">{missingText(kinds)}</TableCell>
                  <TableCell className="max-w-[11rem] truncate" title={payment.vendorName || undefined}>{payment.vendorName || 'Not recorded'}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(payment.dueDate)}</TableCell>
                  <TableCell className="text-right tabular-nums" title={since ? `Since ${formatDay(since)}` : undefined}>{days ?? <span className="text-muted-foreground">Not recorded</span>}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(obligationAmountOf(payment))}</TableCell>
                  <TableCell className="max-w-[9rem] truncate" title={owner}>{owner}</TableCell>
                  <TableCell><StatusBadge status={payment.status} /></TableCell>
                  <TableCell className="max-w-[11rem] truncate" title={payment.projectName || undefined}>{payment.projectName || '—'}</TableCell>
                  <TableCell className="max-w-[10rem] truncate" title={payment.department || undefined}>{payment.department || '—'}</TableCell>
                </TableRow>
              );
            })}
            {!rows.length && <TableEmpty colSpan={10}>{all.length ? 'Nothing matches. Clear the filters to see every payment.' : 'Nothing is missing.'}</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      {rows.length > 0 && (
        <RpPanel title="Who to ask" info="Payments in the list above, by owner. The ten with the most.">
          <RpBarList rows={byOwner.slice(0, 10)} total={rows.length} format={(value) => plural(value, 'payment')} />
        </RpPanel>
      )}
    </ReportFrame>
  );
}

/** Next needs a Suspense boundary around whatever reads the query string. */
export default function MissingDocumentsReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <MissingDocuments />
    </Suspense>
  );
}
