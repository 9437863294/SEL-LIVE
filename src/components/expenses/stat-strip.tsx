'use client';

/**
 * The Expenses figure strip: a few figures in one slim card, each with its count or a short note
 * under it. The dashboard, a department register and My requests all open on it.
 */

import type { ReactNode } from 'react';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';

export interface StatFigure {
  label: string;
  value: ReactNode;
  /** A short line under the figure: how many requests it covers. */
  note?: string;
  /** The dot's colour. Decorative; the label says what the figure is. */
  accent: string;
  /** What the figure counts, behind an (i). */
  info?: string;
}

/** Tailwind has to see each class written out. */
const COLUMNS: Record<number, string> = { 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4', 5: 'md:grid-cols-5' };

export function StatStrip({ label, figures, className }: { label: string; figures: readonly StatFigure[]; className?: string }) {
  const odd = figures.length % 2 === 1;
  return (
    <section
      aria-label={label}
      className={cn(
        'grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow-sm',
        COLUMNS[figures.length],
        className,
      )}
    >
      {figures.map((figure, index) => (
        <div
          key={figure.label}
          // Two to a row on a phone; with an odd number the first takes a row of its own.
          className={cn('min-w-0 bg-card px-3 py-2 sm:px-3.5', odd && index === 0 && 'col-span-2 sm:col-span-1', odd && index === 0 && figures.length === 5 && 'sm:col-span-2 md:col-span-1')}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: figure.accent }} aria-hidden="true" />
            <span className="truncate" title={figure.label}>
              {figure.label}
            </span>
            {figure.info && <InfoTip label={`About ${figure.label.toLowerCase()}`}>{figure.info}</InfoTip>}
          </div>
          <div className="mt-0.5 break-words text-lg font-extrabold leading-tight tabular-nums">{figure.value}</div>
          {figure.note && (
            <div className="truncate text-[11px] text-muted-foreground" title={figure.note}>
              {figure.note}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
