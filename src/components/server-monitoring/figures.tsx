'use client';

/** Figures in one slim strip: a dot and a label, the figure, a line under it. */

import type { ReactNode } from 'react';

import { SectionTitle } from '@/components/application-update-status/ui';
import { InfoTip } from '@/components/shared/info-tip';
import { NO_DATA } from '@/lib/server-monitoring/format';
import type { HealthState } from '@/lib/server-monitoring/health';
import { cn } from '@/lib/utils';

export type FigureTone = 'plain' | HealthState;
const DOT: Record<FigureTone, string> = { plain: 'bg-sky-500', healthy: 'bg-emerald-500', warning: 'bg-amber-500', critical: 'bg-rose-500', unknown: 'bg-slate-400' };
/** The state in words beside the figure, for whoever cannot tell the dots apart. */
const WORD: Partial<Record<FigureTone, { text: string; look: string }>> = { warning: { text: 'Warning', look: 'text-amber-800' }, critical: { text: 'Critical', look: 'text-red-700' } };

/** `titled` where strips about different times stand on one screen. */
export function FigureStrip({ label, columns, titled = false, children }: { label: string; columns: 3 | 4 | 5 | 6 | 8; titled?: boolean; children: ReactNode }) {
  const strip = (
    <section
      aria-label={label}
      className={cn(
        'grid grid-cols-2 gap-px max-sm:[&>:last-child:nth-child(odd)]:col-span-2 overflow-hidden rounded-xl border border-border/60 bg-border/60 shadow-sm',
        columns === 3 ? 'sm:grid-cols-3' : columns === 5 ? 'sm:grid-cols-5' : columns === 6 ? 'sm:grid-cols-3 2xl:grid-cols-6' : 'sm:grid-cols-4',
        columns === 8 && '2xl:grid-cols-8',
      )}
    >
      {children}
    </section>
  );
  if (!titled) return strip;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <SectionTitle>{label}</SectionTitle>
      {strip}
    </div>
  );
}

export const NOT_SET_UP = 'Not set up yet';

export function Figure({ label, value, detail, tone = 'plain', says, info }: { label: string; value: ReactNode; detail?: string; tone?: FigureTone; /** Another word for the tone than Warning or Critical. */ says?: string; info?: ReactNode }) {
  const none = value === NO_DATA || value === NOT_SET_UP;
  // A badge already says it.
  const word = typeof value === 'string' && !none ? WORD[tone] : undefined;
  return (
    <div className="min-w-0 bg-card px-3 py-2 sm:px-3.5">
      <div className="flex min-h-[1.125rem] min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[none ? 'unknown' : tone])} aria-hidden="true" />
        <span className="min-w-0 leading-tight">{label}</span>
        {info ? <InfoTip label={`About ${label}`}>{info}</InfoTip> : null}
      </div>
      <div className={cn('mt-0.5 break-words leading-tight tabular-nums', none ? 'py-0.5 text-sm font-medium text-muted-foreground' : 'text-lg font-bold text-foreground')} title={typeof value === 'string' ? value : undefined}>
        {value}
        {word ? <span className={cn('ml-1.5 text-[11px] font-semibold', word.look)}>{says ?? word.text}</span> : null}
      </div>
      {detail ? (
        <div className="break-words text-[11px] leading-snug text-muted-foreground">{detail}</div>
      ) : null}
    </div>
  );
}
