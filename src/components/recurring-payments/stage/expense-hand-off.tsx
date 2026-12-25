'use client';

/**
 * The hand-over to Expenses after a bill's last step: what the request will say, shown before the
 * person confirms, and how sending it went.
 */

import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { AlertTriangle, Send } from 'lucide-react';
import { db } from '@/lib/firebase';
import { expenseDetailsOf, RP_COLLECTIONS, type PaymentObligation, type RecurringExpenseSettings, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import type { SendOutcome } from '@/lib/recurring-payments-expense-client';
import { money } from './stage-format';

export const EXPENSE_REQUESTS_HREF = '/recurring-payments/expense-requests';

/** How the hand-over went, to follow "Approved". `earlierNo` is the request the payment already had. */
export function handOffText(outcome: SendOutcome | null, earlierNo?: string): string {
  if (!outcome) return 'It waits under Expense Requests.';
  if (outcome.ok) return outcome.already ? `It is on expense request ${outcome.requestNo}.` : `Expense request ${outcome.requestNo} ${outcome.requestNo === earlierNo ? 'sent again' : 'raised'}.`;
  const why = outcome.missing?.length && outcome.reason.startsWith('Not known') ? `${outcome.missing.join(', ')} not known.` : outcome.reason;
  return `It could not be sent to Expenses: ${why}`;
}

interface MasterRead {
  masterId: string;
  master: RecurringPaymentMaster | null;
  /** Somebody here only because the step names them may not read masters. */
  refused: boolean;
}

/** The request this payment would raise, worked out as the server works it out. */
function useRequestPreview(payment: PaymentObligation, expense: RecurringExpenseSettings) {
  const { masterId } = payment;
  const [read, setRead] = useState<MasterRead | null>(null);
  useEffect(() => {
    if (!masterId) return;
    let live = true;
    getDoc(doc(db, RP_COLLECTIONS.masters, masterId))
      .then((snapshot) => live && setRead({ masterId, master: (snapshot.data() as RecurringPaymentMaster | undefined) ?? null, refused: false }))
      .catch(() => live && setRead({ masterId, master: null, refused: true }));
    return () => {
      live = false;
    };
  }, [masterId]);
  // A manual payment has no master: everything is on the payment or in the settings.
  const answer = !masterId ? { master: null, refused: false } : read?.masterId === masterId ? read : null;
  const { details, missing } = expenseDetailsOf(payment, answer?.master, expense);

  const departmentId = answer && !answer.refused ? details.departmentId : '';
  const [department, setDepartment] = useState<{ id: string; name: string; gone: boolean } | null>(null);
  useEffect(() => {
    if (!departmentId) return;
    let live = true;
    getDoc(doc(db, 'departments', departmentId))
      .then((snapshot) => live && setDepartment({ id: departmentId, name: String(snapshot.data()?.name ?? ''), gone: !snapshot.exists() }))
      .catch(() => live && setDepartment({ id: departmentId, name: '', gone: false }));
    return () => {
      live = false;
    };
  }, [departmentId]);
  const known = department?.id === departmentId ? department : null;
  return {
    /** Settled enough to be shown: false while the master or the department's name is being read. */
    isReady: Boolean(answer && (!departmentId || known)),
    isRefused: Boolean(answer?.refused),
    details,
    departmentName: known?.name ?? '',
    missing: known?.gone ? ['department', ...missing] : missing,
  };
}

/**
 * Said on the last step, before the person confirms. What is missing does not hold the approval back:
 * the payment then waits under Expense Requests until somebody fills it in.
 */
export function ExpenseHandOffNote({ payment, expense, entersBill }: { payment: PaymentObligation; expense: RecurringExpenseSettings; /** This action enters the bill, so its amount is still in the form. */ entersBill: boolean }) {
  const { isReady, isRefused, details, departmentName, missing: unknown } = useRequestPreview(payment, expense);
  // Until a bill is recorded the amount is only an estimate, which the server does not send.
  const hasBill = Number(payment.billAmount) > 0;
  const missing = [...unknown.filter((item) => item !== 'amount'), ...(entersBill || (hasBill && !unknown.includes('amount')) ? [] : ['bill amount'])];
  const heads = [details.headOfAccount, details.subHeadOfAccount].filter(Boolean).join(' › ');
  const amount = entersBill ? 'for the bill amount entered here' : hasBill ? money(details.amount) : '';
  const summary = isReady ? [...(isRefused ? [] : [departmentName, heads]), amount].filter(Boolean).join(', ') : '';
  const earlierNo = payment.expense?.requestNo;

  const lead = expense.autoSend
    ? earlierNo
      ? `This sends expense request ${earlierNo} again`
      : 'This raises an expense request'
    : 'This is the last step. The payment then waits under Expense Requests to be sent';
  return (
    <div className="shrink-0 space-y-1 text-sm" aria-live="polite">
      <p className="flex items-start gap-2">
        <Send className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 break-words">
          {lead}
          {summary ? <>: <span className="font-medium">{summary}</span></> : '.'}
        </span>
      </p>
      {isReady && !isRefused && missing.length > 0 && (
        <p className="flex items-start gap-2 text-amber-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">Not known yet: {missing.join(', ')}. You can still confirm: it waits under Expense Requests until this is filled in.</span>
        </p>
      )}
    </div>
  );
}
