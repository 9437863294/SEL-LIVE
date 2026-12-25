'use client';

/**
 * Sending approved bills to Expenses, linking one already raised there, and the badge that says
 * where a payment is. Shared by the register, the payment page, the step pages and Expense Requests.
 *
 * The caller decides who sees the buttons (`useMaySend`); the server asks the same question again.
 */

import { useState } from 'react';
import { StatusBadge } from '@/components/shared/status-badge';
import type { PaymentObligation, RecurringWorkflowStep } from '@/lib/recurring-payments';
import type { SendOutcome } from '@/lib/recurring-payments-expense-client';
import { asStored, placeBadgeOf } from './expense-rows';
import { LinkRequestForm } from './link-request-form';
import { SendManyForm } from './send-many-form';
import { SendOneForm } from './send-one-form';

export interface SendToExpensesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payments: PaymentObligation[];
  /** One result per payment sent; after several, once the results have been read. */
  onDone?: (outcomes: SendOutcome[]) => void;
}

/** Mounted only while open, so every opening starts clean. */
export function SendToExpensesDialog({ open, ...rest }: SendToExpensesDialogProps) {
  return open ? <OpenSendDialog {...rest} /> : null;
}

function OpenSendDialog({ onOpenChange, payments, onDone }: Omit<SendToExpensesDialogProps, 'open'>) {
  // As they were when the dialog opened: a payment leaves its list the moment it is sent, and the
  // results still have to be shown. Lists lay "Overdue" over the status; what may be sent is judged
  // on the stored one.
  const [chosen] = useState(() => payments.map(asStored));
  const done = (outcomes: SendOutcome[]) => onDone?.(outcomes);
  if (!chosen.length) return null;
  return chosen.length === 1 ? <SendOneForm payment={chosen[0]} onOpenChange={onOpenChange} onDone={done} /> : <SendManyForm payments={chosen} onOpenChange={onOpenChange} onDone={done} />;
}

export interface LinkRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: PaymentObligation | null;
  onDone?: () => void;
}

export function LinkRequestDialog({ open, onOpenChange, payment, onDone }: LinkRequestDialogProps) {
  return open && payment ? <LinkRequestForm key={payment.id} payment={payment} onOpenChange={onOpenChange} onDone={() => onDone?.()} /> : null;
}

/** Where a payment is: at one of its own steps, to be sent, with Expenses, in Daily Requisition, or paid. */
export function ExpensePlaceBadge({ payment, steps }: { payment: PaymentObligation; steps: RecurringWorkflowStep[] }) {
  const { label, tone, title } = placeBadgeOf(payment, steps);
  return <StatusBadge tone={tone} title={title ?? label}>{label}</StatusBadge>;
}
