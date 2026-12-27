'use client';

/**
 * What the module's forms share: the field grids, an amount box that reads back in lakhs and crores,
 * the question before leaving with something unsaved, and the bar that keeps the total and Save in
 * reach on a small screen. What they work out from the typed text is in `form-helpers.ts`.
 */

import { useState, type MouseEvent } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { useUnsavedGuard } from '@/components/project-management/use-unsaved-guard';
import { Input } from '@/components/ui/input';
import type { BackNavigation } from '@/hooks/use-back-navigation';
import { groupAmount, parseAmount } from '@/lib/bill-tracking/form-helpers';
import type { GstType } from '@/lib/bill-tracking/types';
import { cn } from '@/lib/utils';

import { Amount } from './bt-ui';

/**
 * A form section's fields: one column on a phone, two on a tablet, three from a laptop, each field
 * one column wide and stretched to fill it. Fixed counts rather than auto-fill, and no field over two
 * columns: with those, the column count moved whenever the width shifted (a scrollbar, the side
 * panel) and a two-column field left a hole or dropped to a row of its own.
 */
export const FORM_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';

/**
 * The amounts of an invoice, left to right. Taxable, CGST, SGST, total GST and gross do not fit on one
 * line beside the side panel once they reach crores, so they take two full rows: what is typed, then
 * what it makes. `wide` and `half` are the cells of each row.
 */
const AMOUNT_ROWS = {
  'cgst-sgst': { grid: 'sm:grid-cols-2 lg:grid-cols-6', taxable: 'sm:col-span-2', part: 'lg:col-span-2', total: 'lg:col-span-3' },
  igst: { grid: 'sm:grid-cols-2 lg:grid-cols-4', taxable: '', part: '', total: '' },
  none: { grid: 'sm:grid-cols-2', taxable: '', part: '', total: '' },
  legacy: { grid: 'sm:grid-cols-3', taxable: '', part: '', total: '' },
} as const satisfies Record<GstType | 'legacy', Record<'grid' | 'taxable' | 'part' | 'total', string>>;

/** The grid and cell classes of the amounts row for a GST type (`legacy` = one unsplit GST figure). */
export const amountRows = (gstType: GstType | 'legacy') => ({ ...AMOUNT_ROWS[gstType], grid: cn('grid grid-cols-1 gap-4', AMOUNT_ROWS[gstType].grid) });

/**
 * An amount in rupees. Typed any way ("1500000", "15,00,000"), read back grouped once the box is left;
 * what is being typed is never rewritten under the cursor. Text that is no amount is outlined red.
 */
export function MoneyInput({ value, onChange, className, ...props }: { value: string; onChange: (value: string) => void; id?: string; required?: boolean; disabled?: boolean; className?: string; placeholder?: string; title?: string; 'aria-label'?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const isUnreadable = draft === null && value.trim() !== '' && parseAmount(value) === null;
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden="true">
        ₹
      </span>
      <Input
        {...props}
        inputMode="decimal"
        aria-invalid={isUnreadable || undefined}
        className={cn('bg-white pl-7 text-right tabular-nums', isUnreadable && 'border-rose-300', className)}
        value={draft ?? groupAmount(value)}
        onFocus={(event) => {
          // A ₹0 is there to be typed over.
          if (parseAmount(event.target.value) === 0) event.target.select();
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(event.target.value);
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  );
}

/** A figure the form works out, in the frame of a field: to the right, never cut. */
export function FigureBox({ value, strong = false }: { value: number; strong?: boolean }) {
  return (
    <div className={cn('flex min-h-10 items-center justify-end rounded-md border px-3 text-sm tabular-nums', strong ? 'border-emerald-200 bg-emerald-50/50 font-bold text-slate-900' : 'bg-white font-semibold')}>
      <Amount value={value} signed />
    </div>
  );
}

/** Under Total GST once a part of it was typed: back to the figures worked out from the taxable. */
export function RecalculateGst({ source, onRecalculate }: { source: string; onRecalculate: () => void }) {
  return (
    <span className="flex flex-wrap gap-x-1.5">
      <span>Typed from {source}.</span>
      <button type="button" className="font-medium text-emerald-700 hover:underline" onClick={onRecalculate}>
        Recalculate
      </button>
    </span>
  );
}

/**
 * Asks before a form with something unsaved is left: by the back arrow or Cancel (give both
 * `onClick`, and render `dialog`), and by closing or reloading the tab.
 */
export function useLeaveGuard(back: BackNavigation, hasUnsaved: boolean, lost: string) {
  const [isLeaving, setIsLeaving] = useState(false);
  useUnsavedGuard(hasUnsaved);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // A Ctrl- or middle-click opens another tab and leaves this one as it is.
    if (hasUnsaved && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      setIsLeaving(true);
      return;
    }
    back.onClick(event);
  };
  const dialog = <ConfirmDialog open={isLeaving} onOpenChange={setIsLeaving} title="Leave without saving?" description={lost} confirmLabel="Leave" cancelLabel="Stay here" destructive onConfirm={() => back.go()} />;
  return { onClick, dialog };
}

/**
 * Put on the form: a field reached by the keyboard scrolls clear of the bar below instead of stopping
 * under it.
 */
export const CLEAR_OF_BAR = '[&_input]:scroll-mb-44 [&_textarea]:scroll-mb-44';

/**
 * The bar at the bottom of the screen while the side panel sits under the form (below `xl`): the figure
 * that matters and Save, with what still stops the save above them. It rests above the app's own bottom
 * bar, and comes down when that one steps aside. Last in the form, so at the end of the page it covers
 * nothing. The figure takes the person to the panel with the rest of the calculation.
 */
export function FormBar({ label, value, panelId, problem, error, children }: { label: string; value: number; panelId: string; problem?: string | null; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] z-20 rounded-xl border border-slate-200 bg-white p-2.5 shadow-lg print:hidden lg:bottom-3 xl:hidden [body:has(.fbn[data-hidden=true])_&]:bottom-3">
      {error ? (
        <p role="alert" className="mb-2 max-h-24 overflow-y-auto text-xs font-medium text-rose-700">
          {error}
        </p>
      ) : problem ? (
        <p className="mb-2 text-xs text-amber-800">{problem}</p>
      ) : null}
      <div className="flex items-center gap-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => document.getElementById(panelId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          <span className="block text-[11px] text-slate-500 underline decoration-dotted underline-offset-2">{label}</span>
          <Amount value={value} signed className="text-base font-semibold text-slate-900" />
        </button>
        {children}
      </div>
    </div>
  );
}
