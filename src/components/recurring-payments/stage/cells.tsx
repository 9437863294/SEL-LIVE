'use client';

/** Table cells the step queue and the approval centre share. */

import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Checkbox } from '@/components/ui/checkbox';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { deadlineOf, timingOf, varianceText } from './stage-format';

/** Dots of the figure strips. */
export const ACCENT = { blue: '#2a78d6', amber: '#d97706', rose: '#e11d48', violet: '#7c3aed', green: '#059669' } as const;

/**
 * Lets a name take whatever width the fixed columns leave and be cut there, so the register fits its
 * card at any width. The full text goes in the cell's `title`.
 */
export const FLEX_CELL = 'max-w-0 truncate';

/** A read that failed, said as such: a refused list must never look like an empty one. */
export function LoadError({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

export function TimingBadge({ payment, today }: { payment: PaymentObligation; today: string }) {
  const timing = timingOf(payment, today);
  return timing ? <StatusBadge tone={timing.tone}>{timing.text}</StatusBadge> : <StatusBadge status={payment.status} />;
}

/** The bill against its baseline; an icon as well as colour when it needs a comment. */
export function VarianceValue({ payment }: { payment: PaymentObligation }) {
  const text = varianceText(payment);
  if (!text) return <span className="text-muted-foreground" title="No bill has been compared yet">—</span>;
  const against = `Against ${currency(payment.varianceBaseline || payment.expectedAmount)}`;
  if (!payment.varianceWarning) return <span className="tabular-nums" title={against}>{text}</span>;
  return (
    <span className="inline-flex items-center gap-1 font-medium tabular-nums text-rose-700" title={`${against}${payment.amountLimitExceeded ? ', above the limit on the master' : ''}. Needs a comment.`}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-label="Needs a comment" />
      {text}
    </span>
  );
}

export function DeadlineValue({ payment, now }: { payment: PaymentObligation; now: number }) {
  const deadline = deadlineOf(payment, now);
  if (!deadline) return <span className="text-muted-foreground">Not set</span>;
  return (
    <span className={deadline.late ? 'inline-flex items-center gap-1 font-medium text-rose-700' : undefined} title={deadline.when}>
      {deadline.late && <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {deadline.text}
    </span>
  );
}

/** Ticks every row on the page; dashed when only some are ticked. */
export function PageCheckbox({ ids, selected, onChange }: { ids: string[]; selected: ReadonlySet<string>; onChange: (next: ReadonlySet<string>) => void }) {
  const ticked = ids.filter((id) => selected.has(id)).length;
  return (
    <Checkbox
      aria-label="Select every payment on this page"
      checked={ticked === 0 ? false : ticked === ids.length ? true : 'indeterminate'}
      onCheckedChange={(on) => {
        const next = new Set(selected);
        for (const id of ids) {
          if (on === true) next.add(id);
          else next.delete(id);
        }
        onChange(next);
      }}
    />
  );
}

export function RowCheckbox({ payment, selected, onChange }: { payment: PaymentObligation; selected: ReadonlySet<string>; onChange: (next: ReadonlySet<string>) => void }) {
  return (
    <Checkbox
      aria-label={`Select ${payment.title}`}
      checked={selected.has(payment.id)}
      onCheckedChange={(on) => {
        const next = new Set(selected);
        if (on === true) next.add(payment.id);
        else next.delete(payment.id);
        onChange(next);
      }}
    />
  );
}
