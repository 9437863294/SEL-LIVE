'use client';

import { useMemo, useState } from 'react';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, inrShort, type MonthColumn } from '@/lib/recurring-payments-analytics';
import { allocateCost, type AllocationRow, type CostMeasure } from '@/lib/recurring-payments-budgets';
import type { ExcelSheet } from '@/lib/report-excel';
import { ALL, ChoiceSelect, LandscapePrint, ViewSwitch, YearSelect } from './matrix/controls';
import { usePages, useScopeNames, useYearOptions } from './matrix/hooks';
import { MonthTable, monthSheetColumns, monthSheetRow, shareText, type MonthTableRow } from './matrix/month-table';
import { PaymentListDialog, type PaymentList } from './matrix/payment-list-dialog';
import { ReportFrame } from './report-frame';
import { RpFilterField, RpStatStrip } from './rp-ui';
import { useObligations, useToday } from './use-rp-data';

const DIMENSIONS = [
  { value: 'project', label: 'Project', plural: 'projects' },
  { value: 'department', label: 'Department', plural: 'departments' },
  { value: 'branch', label: 'Branch', plural: 'branches' },
  { value: 'costCentre', label: 'Cost centre', plural: 'cost centres' },
  { value: 'ledger', label: 'Ledger', plural: 'ledgers' },
  { value: 'category', label: 'Category', plural: 'categories' },
] as const;
type Dimension = (typeof DIMENSIONS)[number]['value'];
const dimension = (value: string) => DIMENSIONS.find((entry) => entry.value === value) ?? DIMENSIONS[0];

export default function CostAllocationReport() {
  const obligations = useObligations();
  const { today } = useToday();
  const { projectOf, departmentOf } = useScopeNames();
  const [year, setYear] = useState(() => financialYearOf(today));
  const [first, setFirst] = useState<Dimension>('project');
  const [second, setSecond] = useState<Dimension | typeof ALL>(ALL);
  const [measure, setMeasure] = useState<CostMeasure>('value');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<PaymentList | null>(null);

  const years = useYearOptions(obligations.rows, today);
  const months = useMemo(() => financialYearMonths(year), [year]);
  const allocation = useMemo(() => {
    const nameOf = (by: Dimension) => (payment: PaymentObligation) => {
      switch (by) {
        case 'project': return projectOf(payment);
        case 'department': return departmentOf(payment);
        case 'branch': return payment.branchName;
        case 'costCentre': return payment.costCentre;
        case 'ledger': return payment.ledger;
        case 'category': return payment.category;
      }
    };
    return allocateCost(obligations.rows, months.map((month) => month.key), [nameOf(first), ...(second === ALL ? [] : [nameOf(second)])], measure);
  }, [obligations.rows, months, first, second, measure, projectOf, departmentOf]);

  const text = search.trim().toLowerCase();
  const rows = useMemo(
    () => (text ? allocation.rows.filter((row) => row.name.toLowerCase().includes(text) || row.children.some((child) => child.name.toLowerCase().includes(text))) : allocation.rows),
    [allocation.rows, text],
  );
  // A search narrows the table, so its totals are added up again over the rows that are left.
  const footer = useMemo(() => {
    const sums: Record<string, number> = {};
    for (const row of rows) for (const [month, amount] of Object.entries(row.months)) sums[month] = (sums[month] || 0) + amount;
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return { months: sums, total, share: allocation.total ? (total / allocation.total) * 100 : null };
  }, [rows, allocation.total]);
  const { shown, paged, pager } = usePages(rows, `${year}|${first}|${second}|${text}`);

  const top = dimension(first);
  const missing = allocation.rows.find((row) => !row.recorded);
  const largest = allocation.rows.find((row) => row.recorded);
  const recordedCount = allocation.rows.length - Number(Boolean(missing));
  const openRow = (row: AllocationRow, parent?: AllocationRow) => {
    const nameOf = (entry: AllocationRow, of: string) => (entry.recorded ? entry.name : `${dimension(of).label} not recorded`);
    setList({ title: `${parent ? `${nameOf(parent, first)}, ` : ''}${nameOf(row, parent ? second : first)}, FY ${year}`, payments: row.payments });
  };
  const name = (row: AllocationRow, parent?: AllocationRow) => (
    <button type="button" className="max-w-full truncate rounded text-left align-bottom underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openRow(row, parent)}>
      {row.name}
      <span className="sr-only">: show the payments</span>
    </button>
  );
  const tableRows: MonthTableRow[] = shown.flatMap((row) => [
    { id: row.id, name: name(row), title: row.name, months: row.months, total: row.total, share: row.share },
    ...row.children.map((child) => ({ id: child.id, name: name(child, row), title: child.name, level: 1 as const, months: child.months, total: child.total, share: child.share })),
  ]);

  const measureText = measure === 'paid' ? 'Paid' : 'Billed value';
  const heading = `${measureText} by ${top.label.toLowerCase()}${second === ALL ? '' : ` and ${dimension(second).label.toLowerCase()}`}`;

  return (
    <ReportFrame
      id="cost-allocation"
      loading={obligations.loading}
      error={obligations.error}
      sheets={obligations.error ? undefined : () => allocationSheets(rows, footer, months, top.label, second === ALL ? null : dimension(second).label)}
      period={[`FY ${year}`, heading, text && `“${search.trim()}”`].filter(Boolean).join(' · ')}
    >
      <LandscapePrint />
      <FilterBar className="print:hidden" search={{ value: search, onChange: setSearch, placeholder: `Search ${top.plural}`, className: 'sm:w-56' }} onClear={() => setSearch('')}>
        <YearSelect value={year} onChange={setYear} years={years} />
        <ViewSwitch label="Amounts" value={measure} onChange={setMeasure} options={[{ value: 'value', label: 'Billed value' }, { value: 'paid', label: 'Paid' }]} />
      </FilterBar>

      {!obligations.error && (
        <>
          <RpStatStrip
            label={`Spend in FY ${year}`}
            figures={[
              { label: measure === 'paid' ? 'Paid' : 'Billed value', value: currency(allocation.total), note: `${allocation.payments.length.toLocaleString('en-IN')} ${allocation.payments.length === 1 ? 'payment' : 'payments'}`, accent: '#2a78d6', info: measure === 'paid' ? 'Money paid out on payments due in this year. Tax deducted (TDS) is not in it.' : 'The bill once received, and the expected amount before. Cancelled, waived and rejected payments are left out.' },
              { label: first === 'category' ? 'Categories' : top.plural.charAt(0).toUpperCase() + top.plural.slice(1), value: recordedCount.toLocaleString('en-IN'), note: 'With a cost this year', accent: '#94a3b8' },
              { label: 'Largest', value: largest ? inrShort(largest.total) : '—', note: largest ? `${largest.name}, ${shareText(largest.share)}` : 'Nothing recorded', accent: '#1baf7a' },
              { label: `No ${top.label.toLowerCase()}`, value: missing ? currency(missing.total) : currency(0), note: missing ? `${missing.payments.length.toLocaleString('en-IN')} ${missing.payments.length === 1 ? 'payment' : 'payments'}, ${shareText(missing.share)}` : 'All recorded', accent: '#eb6834', alert: Boolean(missing), info: `Payments that do not say which ${top.label.toLowerCase()} they are for. Open the “Not recorded” row to see them.` },
            ]}
          />
          <TableCard
            title={heading}
            count={rows.length}
            total={allocation.rows.length}
            noun="row"
            scroll="natural"
            descriptionAs="info"
            description="Each payment is in the month its due date falls in, also under “Paid”, so both views cover the same payments. The share is of the whole year’s total. Press a name for its payments."
            toolbar={
              <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
                <RpFilterField label="Rows" htmlFor="allocation-first">
                  <ChoiceSelect id="allocation-first" label="Rows" value={first} choices={DIMENSIONS} className="sm:w-44" onChange={(value) => { setFirst(value as Dimension); if (value === second) setSecond(ALL); }} />
                </RpFilterField>
                <RpFilterField label="Split each by" htmlFor="allocation-second">
                  <ChoiceSelect id="allocation-second" label="Split each by" value={second} choices={DIMENSIONS.filter((entry) => entry.value !== first)} allLabel="No split" className="sm:w-44" onChange={(value) => setSecond(value as Dimension | typeof ALL)} />
                </RpFilterField>
              </div>
            }
            footer={paged ? <div className="print:hidden"><Pager {...pager} /></div> : undefined}
          >
            <MonthTable
              nameHead={top.label}
              months={months}
              currentMonth={today.slice(0, 7)}
              rows={tableRows}
              showShare
              footer={{ id: 'total', name: 'Total', ...footer }}
              empty={text ? 'Nothing matches the search.' : measure === 'paid' ? `Nothing has been paid on payments due in FY ${year}.` : `No payments fall in FY ${year}.`}
            />
          </TableCard>
        </>
      )}
      <PaymentListDialog list={list} measure={measure} onClose={() => setList(null)} />
    </ReportFrame>
  );
}

function allocationSheets(rows: readonly AllocationRow[], footer: { months: Record<string, number>; total: number; share: number | null }, months: readonly MonthColumn[], first: string, second: string | null): ExcelSheet[] {
  const [name, ...rest] = monthSheetColumns(first, months);
  const share = { header: 'Share', key: 'share', width: 10, numFmt: '0.0%' };
  const count = { header: 'Payments', key: 'count', width: 11 };
  const line = (row: AllocationRow) => ({ ...monthSheetRow(row.name, months, row.months, row.total), count: row.payments.length, share: row.share === null ? '' : row.share / 100 });
  const total = { ...monthSheetRow('Total', months, footer.months, footer.total), count: rows.reduce((sum, row) => sum + row.payments.length, 0), share: footer.share === null ? '' : footer.share / 100 };
  return [
    { name: `By ${first.toLowerCase()}`, columns: [name, count, ...rest, share], rows: [...rows.map(line), total] },
    ...(second ? [{
      name: `By ${first.toLowerCase()} and ${second.toLowerCase()}`,
      columns: [{ header: first, key: 'parent', width: 32 }, { ...name, header: second }, count, ...rest, share],
      rows: [...rows.flatMap((row) => row.children.map((child) => ({ parent: row.name, ...line(child) }))), { parent: 'Total', ...total, name: '' }],
    }] : []),
  ];
}
