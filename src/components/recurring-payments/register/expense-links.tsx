'use client';

/** The request, requisition and voucher numbers of a payment: links for people who may open them. */

import { Fragment, useMemo } from 'react';
import Link from 'next/link';
import { useAuthorization } from '@/hooks/useAuthorization';
import type { PaymentObligation } from '@/lib/recurring-payments';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';

/** The other modules this person may open. A number of a closed one is plain text, not a dead link. */
export interface ExpenseAccess {
  expenses: boolean;
  requisitions: boolean;
  bank: boolean;
}

export function useExpenseAccess(): ExpenseAccess {
  const { can, canAccessModule } = useAuthorization();
  // The register of every request: "My requests" lists only one's own, and these are raised by the server.
  const expenses = can('View All', 'Expenses.Expense Requests');
  const requisitions = canAccessModule('Daily Requisition');
  const bank = canAccessModule('Bank Balance');
  return useMemo(() => ({ expenses, requisitions, bank }), [expenses, requisitions, bank]);
}

export const requestHref = (requestNo: string) => `/expenses/all?q=${encodeURIComponent(requestNo)}`;

function Reference({ href, children }: { href?: string; children: string }) {
  if (!href) return <span title={children}>{children}</span>;
  return (
    <Link prefetch={false} href={href} title={children} className="text-primary hover:underline" onClick={(event) => event.stopPropagation()}>
      {children}
    </Link>
  );
}

const Dash = () => <span className="text-muted-foreground">—</span>;

/** Older payments name a request somebody typed in, with nothing followed behind it. */
export const requestNoOf = (payment: Pick<PaymentObligation, 'expense' | 'expenseRequestNo'>) => payment.expense?.requestNo || payment.expenseRequestNo || '';

export function RequestNo({ payment, access }: { payment: Pick<PaymentObligation, 'expense' | 'expenseRequestNo'>; access: ExpenseAccess }) {
  const requestNo = requestNoOf(payment);
  return requestNo ? <Reference href={access.expenses ? requestHref(requestNo) : undefined}>{requestNo}</Reference> : <Dash />;
}

export function ReceptionNo({ payment, access }: { payment: Pick<PaymentObligation, 'expense'>; access: ExpenseAccess }) {
  const receptionNo = payment.expense?.receptionNo;
  return receptionNo ? <Reference href={access.requisitions ? requisitionHref(receptionNo) : undefined}>{receptionNo}</Reference> : <Dash />;
}

export function VoucherNo({ voucherNo, bankPaymentId, access }: { voucherNo: string; bankPaymentId?: string; access: ExpenseAccess }) {
  return <Reference href={access.bank && bankPaymentId ? voucherHref(bankPaymentId) : undefined}>{voucherNo}</Reference>;
}

/** Every voucher the payment was made by, each once: one voucher may hold two lines of it. */
export function VoucherNos({ payment, access }: { payment: Pick<PaymentObligation, 'expense'>; access: ExpenseAccess }) {
  const vouchers = [...new Map((payment.expense?.vouchers ?? []).map((voucher) => [voucher.bankPaymentId, voucher])).values()];
  if (!vouchers.length) return payment.expense?.manualPaid ? <span>Marked paid by hand</span> : <Dash />;
  return (
    <span className="block max-w-[14rem] truncate">
      {vouchers.map((voucher, index) => (
        <Fragment key={voucher.bankPaymentId}>
          {index > 0 && ', '}
          <VoucherNo voucherNo={voucher.voucherNo || 'Voucher'} bankPaymentId={voucher.bankPaymentId} access={access} />
        </Fragment>
      ))}
    </span>
  );
}
