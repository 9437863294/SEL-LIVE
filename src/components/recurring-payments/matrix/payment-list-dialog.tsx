'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { FormDialog } from '@/components/shared/form-dialog';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { measureOf, type CostMeasure } from '@/lib/recurring-payments-budgets';
import { usePages } from './hooks';

export interface PaymentList {
  title: string;
  payments: PaymentObligation[];
}

/** The payments behind a figure of a report, each with a link to it. Closed when `list` is null. */
export function PaymentListDialog({ list, measure = 'value', onClose }: { list: PaymentList | null; measure?: CostMeasure; onClose: () => void }) {
  // The last list stays on screen while the dialog closes.
  const [last, setLast] = useState(list);
  if (list && list !== last) setLast(list);
  return (
    <FormDialog
      open={Boolean(list)}
      onOpenChange={(open) => !open && onClose()}
      size="xl"
      title={last?.title ?? 'Payments'}
      footer={<Button type="button" variant="outline" onClick={onClose}>Close</Button>}
    >
      {last && <PaymentTable list={last} measure={measure} />}
    </FormDialog>
  );
}

function PaymentTable({ list: { title, payments }, measure }: { list: PaymentList; measure: CostMeasure }) {
  const sorted = useMemo(() => [...payments].sort((a, b) => b.dueDate.localeCompare(a.dueDate) || a.title.localeCompare(b.title)), [payments]);
  const { shown, paged, pager } = usePages(sorted, title);
  const total = payments.reduce((sum, payment) => sum + measureOf(payment, measure), 0);
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border">
        <Table className="min-w-[40rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Payment</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">{measure === 'paid' ? 'Paid' : 'Value'}</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((payment) => (
              <TableRow key={payment.id}>
                <TableCell className="min-w-[10rem] max-w-[16rem] whitespace-normal font-medium">
                  <Link prefetch={false} className="hover:underline" href={`/recurring-payments/payments/${payment.id}`}>{payment.title || 'Untitled payment'}</Link>
                </TableCell>
                <TableCell className="max-w-[12rem] truncate" title={payment.vendorName}>{payment.vendorName || 'Not recorded'}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDay(payment.dueDate)}</TableCell>
                <TableCell className="text-right tabular-nums">{currency(measureOf(payment, measure))}</TableCell>
                <TableCell><StatusBadge status={payment.status} /></TableCell>
              </TableRow>
            ))}
            {!shown.length && <TableEmpty colSpan={5}>No payments here.</TableEmpty>}
          </TableBody>
          {payments.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3}>{payments.length.toLocaleString('en-IN')} payments</TableCell>
                <TableCell className="text-right tabular-nums">{currency(total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      {paged && <Pager {...pager} />}
    </div>
  );
}
