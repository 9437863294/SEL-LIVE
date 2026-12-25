'use client';

import { StatusBadge } from '@/components/shared/status-badge';
import { currency } from '@/lib/recurring-payments';
import { daysBetween, formatDay } from '@/lib/recurring-payments-analytics';
import type { DueItem } from './due-items';
import { masterHref, paymentHref, sumOwed } from './due-items';
import { CellLink, CellText, EXCEL_DATE, EXCEL_MONEY, excelDay, type ReportColumn } from './report-table';
import { requestNoOf } from '../register/expense-links';
import type { WhoHolds } from './use-due-data';

/** Opens the payment, or the master that will raise a planned one (only for those who may see it). */
export function itemHref(item: DueItem, canOpenMasters: boolean): string | undefined {
  if (item.payment) return paymentHref(item.payment.id);
  return item.cycle && canOpenMasters ? masterHref(item.cycle.masterId) : undefined;
}

/** `Today`, `Tomorrow`, `5 days`, `2 days ago`. */
export function daysLeftText(dueDate: string, today: string): string {
  if (!dueDate) return '—';
  const days = daysBetween(today, dueDate);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return days > 0 ? `${days} days` : `${-days} day${days === -1 ? '' : 's'} ago`;
}

export function ItemStatus({ item }: { item: DueItem }) {
  return <StatusBadge status={item.status} className={item.planned ? 'border-dashed' : undefined} />;
}

/** The columns of a list that mixes raised payments with planned cycles. */
export function dueItemColumns({ today, who, canOpenMasters }: { today: string; who: WhoHolds; canOpenMasters: boolean }): Record<string, ReportColumn<DueItem>> {
  const text = (key: string, label: string, read: (item: DueItem) => string | undefined, options: Partial<ReportColumn<DueItem>> = {}): ReportColumn<DueItem> => ({
    key,
    label,
    cell: (item) => <CellText>{read(item)}</CellText>,
    excel: (item) => read(item) || '',
    excelWidth: 22,
    ...options,
  });
  return {
    payment: {
      key: 'payment',
      label: 'Payment',
      cell: (item) => <CellLink href={itemHref(item, canOpenMasters)}>{item.title}</CellLink>,
      excel: (item) => item.title,
      excelWidth: 36,
    },
    due: { key: 'due', label: 'Due date', cell: (item) => formatDay(item.dueDate), excel: (item) => excelDay(item.dueDate), excelFormat: EXCEL_DATE, excelWidth: 14 },
    left: { key: 'left', label: 'Days left', cell: (item) => daysLeftText(item.dueDate, today), excel: (item) => (item.dueDate ? daysBetween(today, item.dueDate) : null), excelWidth: 10 },
    vendor: text('vendor', 'Vendor', (item) => item.vendorName, { excelWidth: 28 }),
    holder: text('holder', 'With', (item) => who.holderText(item.payment), { excelWidth: 26 }),
    step: text('step', 'Step', (item) => who.stepOf(item.payment)),
    requestNo: text('requestNo', 'Request no.', (item) => item.payment && requestNoOf(item.payment), { optional: true }),
    owed: {
      key: 'owed',
      label: 'To pay',
      numeric: true,
      cell: (item) => currency(item.owed),
      excel: (item) => item.owed,
      excelFormat: EXCEL_MONEY,
      total: (items) => currency(sumOwed(items)),
    },
    status: { key: 'status', label: 'Status', cell: (item) => <ItemStatus item={item} />, excel: (item) => item.status, excelWidth: 20 },
    basis: { key: 'basis', label: 'Amount is', optional: true, cell: (item) => item.basis, excel: (item) => item.basis, excelWidth: 12 },
    raised: { key: 'raised', label: 'Raised', cell: (item) => (item.planned ? 'Not yet' : 'Yes'), excel: (item) => (item.planned ? 'Not yet' : 'Yes'), excelWidth: 10 },
    category: text('category', 'Category', (item) => item.category, { optional: true }),
    project: text('project', 'Project', (item) => item.projectName, { optional: true, excelWidth: 28 }),
    department: text('department', 'Department', (item) => item.department, { optional: true }),
    branch: text('branch', 'Branch', (item) => item.branchName, { optional: true }),
    owner: text('owner', 'Owner', (item) => who.personName(item.assignedTo), { optional: true }),
    billNumber: text('billNumber', 'Bill no.', (item) => item.billNumber, { optional: true }),
    expected: {
      key: 'expected',
      label: 'Expected',
      numeric: true,
      optional: true,
      cell: (item) => currency(Number(item.payment?.expectedAmount ?? item.amount)),
      excel: (item) => Number(item.payment?.expectedAmount ?? item.amount),
      excelFormat: EXCEL_MONEY,
    },
    bill: {
      key: 'bill',
      label: 'Bill amount',
      numeric: true,
      optional: true,
      cell: (item) => (item.payment?.billAmount ? currency(item.payment.billAmount) : '—'),
      excel: (item) => item.payment?.billAmount || null,
      excelFormat: EXCEL_MONEY,
    },
    paid: {
      key: 'paid',
      label: 'Paid so far',
      numeric: true,
      optional: true,
      cell: (item) => (item.payment ? currency(Number(item.payment.paidAmount || 0)) : '—'),
      excel: (item) => (item.payment ? Number(item.payment.paidAmount || 0) : null),
      excelFormat: EXCEL_MONEY,
    },
    source: text('source', 'Source', (item) => (item.sourceType === 'Manual' ? 'Entered by hand' : 'Recurring'), { optional: true, excelWidth: 16 }),
    reference: { key: 'reference', label: 'Payment ID', optional: true, cell: (item) => <CellText>{item.payment?.id}</CellText>, excel: (item) => item.payment?.id || '', excelWidth: 26 },
  };
}
