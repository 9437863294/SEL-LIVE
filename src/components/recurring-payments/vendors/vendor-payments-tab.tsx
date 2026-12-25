'use client';

/** Every payment raised against one vendor, by the financial year it is due in. */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileSpreadsheet, ReceiptIndianRupee } from 'lucide-react';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { currency, isOpenObligation, obligationAmountOf, outstandingAmountOf, recurringDateOnly } from '@/lib/recurring-payments';
import { financialYearOf, financialYearsOf, formatDay, isVoided } from '@/lib/recurring-payments-analytics';
import { exportWorkbook } from '@/lib/report-excel';
import { RpEmpty } from '../rp-ui';
import type { ObligationRow } from '../use-rp-data';
import { QuickViews, RowLink } from './register-parts';

export type PaymentsShown = 'all' | 'open' | 'overdue';
export const PAYMENTS_SHOWN: Array<{ value: PaymentsShown; label: string }> = [{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue' }];
const TESTS: Record<PaymentsShown, (payment: ObligationRow) => boolean> = {
  all: () => true,
  open: isOpenObligation,
  overdue: (payment) => payment.status === 'Overdue',
};

const PAGE_SIZE = 50;
const owedOn = (payment: ObligationRow) => (isOpenObligation(payment) ? outstandingAmountOf(payment) : 0);

export function VendorPaymentsTab({ vendorName, payments, today, shown, year, onChange }: {
  vendorName: string;
  payments: ObligationRow[];
  today: string;
  /** Both live in the address, so the figures above can open exactly the rows they count. */
  shown: PaymentsShown;
  year: string;
  onChange: (next: { show?: PaymentsShown; year?: string }) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const needle = search.trim().toLowerCase();
  const matching = payments.filter(
    (payment) =>
      (!year || (payment.dueDate && financialYearOf(payment.dueDate) === year)) &&
      (!needle || `${payment.title} ${payment.billNumber ?? ''} ${payment.category} ${payment.projectName ?? ''}`.toLowerCase().includes(needle)),
  );
  const rows = matching.filter(TESTS[shown]).sort((a, b) => (b.dueDate || '').localeCompare(a.dueDate || '') || a.title.localeCompare(b.title));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  // Voided payments are listed, but owe nothing and count in no total.
  const counted = rows.filter((payment) => !isVoided(payment));
  const sum = (pick: (payment: ObligationRow) => number) => counted.reduce((total, payment) => total + pick(payment), 0);

  const columns: Array<ListColumn<ObligationRow>> = [
    { header: 'Payment', mobile: 'title', cell: (payment) => <RowLink href={`/recurring-payments/payments/${payment.id}`} title={payment.title} className="block max-w-[17rem] truncate font-medium hover:underline">{payment.title}</RowLink> },
    { header: 'Bill no.', cell: (payment) => <span className="block max-w-[8rem] truncate" title={payment.billNumber}>{payment.billNumber || '—'}</span> },
    { header: 'Due date', className: 'whitespace-nowrap', cell: (payment) => formatDay(payment.dueDate) },
    { header: 'Amount', align: 'right', cell: (payment) => currency(obligationAmountOf(payment)) },
    { header: 'Paid', align: 'right', cell: (payment) => currency(Number(payment.paidAmount || 0)) },
    { header: 'Outstanding', align: 'right', cell: (payment) => currency(owedOn(payment)) },
    { header: 'Paid on', className: 'whitespace-nowrap', cell: (payment) => formatDay(payment.paymentDate) },
    { header: 'Status', mobile: 'aside', cell: (payment) => <StatusBadge status={payment.status} /> },
  ];

  async function exportExcel() {
    try {
      await exportWorkbook(`vendor-payments-${recurringDateOnly(new Date())}.xlsx`, [{
        name: 'Payments',
        columns: [
          { header: 'Vendor', key: 'vendor', width: 32 }, { header: 'Payment', key: 'title', width: 40 }, { header: 'Category', key: 'category', width: 22 }, { header: 'Project', key: 'project', width: 30 },
          { header: 'Bill no.', key: 'billNumber', width: 18 }, { header: 'Bill date', key: 'billDate', width: 14 }, { header: 'Due date', key: 'dueDate', width: 14 },
          { header: 'Amount', key: 'amount', width: 15, numFmt: '#,##0.00' }, { header: 'Paid', key: 'paid', width: 15, numFmt: '#,##0.00' }, { header: 'Outstanding', key: 'outstanding', width: 15, numFmt: '#,##0.00' },
          { header: 'Paid on', key: 'paidOn', width: 14 }, { header: 'Status', key: 'status', width: 20 },
        ],
        rows: rows.map((payment) => ({
          vendor: vendorName, title: payment.title, category: payment.category || '', project: payment.projectName || '', billNumber: payment.billNumber || '', billDate: payment.billDate || '', dueDate: payment.dueDate,
          amount: obligationAmountOf(payment), paid: Number(payment.paidAmount || 0), outstanding: owedOn(payment), paidOn: payment.paymentDate || '', status: payment.status,
        })),
      }]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    }
  }

  return (
    <TableCard
      title="Payments"
      icon={ReceiptIndianRupee}
      description="The amount is the bill once it is received, the expected amount before that. Cancelled, waived and rejected payments are listed but not counted in the totals."
      descriptionAs="info"
      count={rows.length}
      total={payments.length}
      noun="payment"
      scroll="natural"
      toolbar={
        <div className="space-y-2.5">
          <QuickViews value={shown} onChange={(show) => { setPage(1); onChange({ show }); }} views={PAYMENTS_SHOWN.map((item) => ({ ...item, count: matching.filter(TESTS[item.value]).length }))} />
          <FilterBar
            search={{ value: search, onChange: (value) => { setSearch(value); setPage(1); }, placeholder: 'Search payment or bill no.' }}
            activeCount={year ? 1 : 0}
            onClear={() => { setSearch(''); setPage(1); onChange({ year: '' }); }}
            actions={<Button variant="outline" onClick={exportExcel} disabled={!rows.length}><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</Button>}
          >
            <Select value={year || 'all'} onValueChange={(value) => { setPage(1); onChange({ year: value === 'all' ? '' : value }); }}>
              <SelectTrigger aria-label="Financial year due"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All years</SelectItem>
                {[...new Set([...financialYearsOf(payments, today), ...(year ? [year] : [])])].map((option) => <SelectItem key={option} value={option}>FY {option}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterBar>
        </div>
      }
      footer={rows.length > 0 ? (
        <div className="space-y-2">
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span>Amount <b className="tabular-nums text-foreground">{currency(sum(obligationAmountOf))}</b></span>
            <span>Paid <b className="tabular-nums text-foreground">{currency(sum((payment) => Number(payment.paidAmount || 0)))}</b></span>
            <span>Outstanding <b className="tabular-nums text-foreground">{currency(sum(owedOn))}</b></span>
          </p>
          {rows.length > PAGE_SIZE && <Pager page={current} pages={pages} total={rows.length} pageSize={PAGE_SIZE} onPage={setPage} />}
        </div>
      ) : undefined}
    >
      <div className="max-sm:p-3">
        <DataList
          rows={rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)}
          columns={columns}
          frameless
          cardHref={(payment) => `/recurring-payments/payments/${payment.id}`}
          onRowClick={(payment) => router.push(`/recurring-payments/payments/${payment.id}`)}
          empty={<RpEmpty className="m-3">{payments.length ? 'No payments match here.' : 'No payments have been raised for this vendor.'}</RpEmpty>}
        />
      </div>
    </TableCard>
  );
}
