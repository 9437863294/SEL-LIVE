'use client';

import { useMemo, type ReactNode } from 'react';
import Link from 'next/link';
import { useAuthorization } from '@/hooks/useAuthorization';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';
import { cn } from '@/lib/utils';

/**
 * Where a request, a requisition and a voucher open, for somebody who may open them; blank for
 * anybody else, who sees the number as plain text. A request opens in Expenses' register of every
 * request: "My requests" lists only one's own, and these are raised by the server.
 */
export function useExpenseLinks() {
  const { can, canAccessModule } = useAuthorization();
  const mayExpenses = can('View All', 'Expenses.Expense Requests');
  const mayRequisitions = canAccessModule('Daily Requisition');
  const mayBank = canAccessModule('Bank Balance');
  return useMemo(
    () => ({
      request: (requestNo?: string) => (mayExpenses && requestNo ? `/expenses/all?q=${encodeURIComponent(requestNo)}` : ''),
      requisition: (receptionNo?: string) => (mayRequisitions && receptionNo ? requisitionHref(receptionNo) : ''),
      voucher: (bankPaymentId?: string) => (mayBank && bankPaymentId ? voucherHref(bankPaymentId) : ''),
    }),
    [mayBank, mayExpenses, mayRequisitions],
  );
}

/** A record's number: a link where there is one to follow, text where there is not. */
export function RecordNo({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const look = cn('font-medium [overflow-wrap:anywhere]', className);
  return href ? <Link href={href} className={cn(look, 'text-primary hover:underline')}>{children}</Link> : <span className={look}>{children}</span>;
}
