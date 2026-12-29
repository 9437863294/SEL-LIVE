'use client';

/**
 * The pieces of the Project Dashboard: a card for one module's figures, the lines of the modules with
 * none, and the cards of Supply, Civil and Erection. The frame and the money format are the app's.
 */

import Link from 'next/link';
import { AlertTriangle, CheckCircle2, CircleDashed, Lock, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { ChartPanel } from '@/components/bill-tracking/chart-panel';
import { Amount, BtError, percentText } from '@/components/bill-tracking/bt-ui';
import { StatusBadge } from '@/components/shared/status-badge';
import { Skeleton } from '@/components/ui/skeleton';
import type { ScopeStatus } from '@/lib/project-dashboard/scopes';
import { cn } from '@/lib/utils';

/** Why a part has no figures: the right that shows them. */
export function Closed({ needs }: { needs: string }) {
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Not open to you. It takes {needs}.</span>
    </p>
  );
}

export function Nothing({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/* ── A card of one module's figures ──────────────────────────────────────────────────────────── */

export interface Fact {
  label: string;
  value: ReactNode;
  /** A short fact after the value: "214 km". */
  note?: string;
  tone?: 'danger' | 'warning';
  /** Said on hover, where the value alone does not say why. */
  title?: string;
}

/** What a card says, in the same places on every card: one figure, one bar, up to three facts. */
export interface CardBody {
  icon: LucideIcon;
  figure: ReactNode;
  /** What the figure is, after it: "running", "ordered". */
  unit: string;
  detail?: ReactNode;
  badge?: { tone: 'danger' | 'warning' | 'success'; text: string };
  bar?: ReactNode;
  facts: readonly Fact[];
  /** Rows of the figure this person may not see. */
  leftOut?: number;
  /** The rights of the card's closed parts, by the name of the part. */
  closed?: readonly string[];
  /** The register behind this figure, where it is not the panel's own. */
  href?: string;
}

const FACT_TONE = { danger: 'text-rose-700', warning: 'text-amber-700' } as const;

function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className={cn('mt-auto grid divide-x divide-slate-100 border-t border-slate-100 pt-3', facts.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0 px-3 first:pl-0 last:pr-0" title={fact.title}>
          <dt className="text-xs leading-tight text-muted-foreground">{fact.label}</dt>
          <dd className={cn('mt-0.5 text-sm font-semibold tabular-nums', fact.tone && FACT_TONE[fact.tone])}>
            {fact.value}
            {fact.note ? <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{fact.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface Slice {
  label: string;
  /** What the slice's width is measured by. */
  size: number;
  value: ReactNode;
  className: string;
}

/* Bill Tracking's validated three in their fixed order, then grey for the rest. */
const SLICE_COLOURS = ['bg-[#2a78d6] dark:bg-[#3987e5]', 'bg-[#1baf7a] dark:bg-[#199e70]', 'bg-[#eb6834] dark:bg-[#d95926]', 'bg-slate-400'] as const;
/** Slices a bar shows: three named ones and the rest together. */
export const SLICES = SLICE_COLOURS.length;
export const sliceColour = (index: number): string => SLICE_COLOURS[Math.min(index, SLICES - 1)]!;

/** One whole and what it is made of. The names and figures are under it, so colour never says it alone. */
export function SplitBar({ slices }: { slices: readonly Slice[] }) {
  const here = slices.filter((slice) => slice.size > 0);
  if (!here.length) return null;
  return (
    <div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {here.map((slice) => (
          <div key={slice.label} className={cn('min-w-1 basis-0', slice.className)} style={{ flexGrow: slice.size }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {here.map((slice) => (
          <li key={slice.label} className="flex min-w-0 items-center gap-1.5">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', slice.className)} aria-hidden="true" />
            <span className="min-w-0 truncate text-muted-foreground" title={slice.label}>{slice.label}</span>
            <span className="shrink-0 font-semibold tabular-nums">{slice.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A module's card: what it says, or its place while that is on its way or could not be read. */
export function FigureCard({ title, description, href, body, error, onRetry, className }: { title: string; description?: string; href?: string; body: CardBody | null; error?: string | null; onRetry: () => void; className?: string }) {
  const Icon = body?.icon;
  return (
    <div className={cn('flex min-w-0 [&>section]:w-full', className)}>
      <ChartPanel title={title} description={description} href={body?.href ?? href} bodyClassName="flex flex-col gap-3">
        {error ? <BtError message={body ? `Not refreshed: ${error}` : error} onRetry={onRetry} /> : null}
        {body && Icon ? (
          <>
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700" aria-hidden="true">
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0">
                    <span className="text-xl font-semibold leading-tight tabular-nums">{body.figure}</span> <span className="text-sm text-muted-foreground">{body.unit}</span>
                  </p>
                  {body.badge ? <StatusBadge tone={body.badge.tone}>{body.badge.text}</StatusBadge> : null}
                </div>
                {body.detail ? <div className="text-xs text-muted-foreground">{body.detail}</div> : null}
              </div>
            </div>
            {body.bar}
            {body.leftOut ? <p className="text-xs text-amber-700">{body.leftOut.toLocaleString('en-IN')} more record{body.leftOut === 1 ? ' is' : 's are'} not open to you, so not counted here.</p> : null}
            {body.closed?.length ? <p className="text-xs text-muted-foreground">Not open to you: {body.closed.join(', ')}.</p> : null}
            <Facts facts={body.facts} />
          </>
        ) : error ? null : (
          <div className="space-y-4" role="status" aria-label={`Loading ${title}`}>
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )}
      </ChartPanel>
    </div>
  );
}

export interface QuietLine {
  key: string;
  title: string;
  text: ReactNode;
  closed: boolean;
  href?: string;
}

/** The modules with nothing to draw, a line each: nothing recorded, or not open to this person. */
export function QuietLines({ lines }: { lines: readonly QuietLine[] }) {
  if (!lines.length) return null;
  return (
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Nothing to show">
      {lines.map((line) => {
        const Icon = line.closed ? Lock : CircleDashed;
        return (
          <li key={line.key} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-4 py-2 text-[12.5px]">
            <Icon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="font-semibold">{line.title}</span>
            <span className="min-w-0 text-muted-foreground">{line.text}</span>
            {line.href ? (
              <Link href={line.href} className="ml-auto shrink-0 font-medium text-emerald-700 hover:underline" aria-label={`Open ${line.title}`}>
                Open
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/* ── Supply, Civil and Erection ──────────────────────────────────────────────────────────────── */

const SCOPE_WORDS = {
  supply: { title: 'Supply', done: 'Received at site', agreed: 'Accepted by the client' },
  civil: { title: 'Civil', done: 'Work done', agreed: 'Certified by the client' },
  erection: { title: 'Erection', done: 'Work done', agreed: 'Certified by the client' },
} as const;

export function ShareBar({ label, amount, percent, className }: { label: string; amount: number; percent: number | null; className: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
        <span className="shrink-0 tabular-nums">
          <Amount value={amount} compact className="font-semibold" /> <span className="text-muted-foreground">{percentText(percent)}</span>
        </span>
      </div>
      {/* The bar repeats the percentage beside it, so it is decoration to a screen reader. */}
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        <div className={cn('h-full rounded-full', className)} style={{ width: `${Math.max(0, Math.min(100, percent ?? 0))}%` }} />
      </div>
    </div>
  );
}

export function ScopeCard({ scope, href }: { scope: ScopeStatus; href?: string }) {
  const words = SCOPE_WORDS[scope.key];
  const behind = scope.aheadPoints !== null && scope.aheadPoints < 0;
  return (
    <ChartPanel as="h3" title={words.title} href={href} linkLabel={`Open ${words.title}`} aside={scope.lines ? `${scope.lines.toLocaleString('en-IN')} BOQ line${scope.lines === 1 ? '' : 's'}` : undefined} bodyClassName="space-y-3">
      {scope.lines === 0 ? (
        <Nothing>No {words.title} line in the BOQ.</Nothing>
      ) : (
        <>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Total value</p>
              <Amount value={scope.total} compact className="text-lg font-semibold" />
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Left to do</p>
              <Amount value={scope.left} compact className="text-lg font-semibold" />
            </div>
          </div>
          {scope.total === 0 ? <p className="text-xs text-amber-700">The BOQ lines have no price, so progress cannot be shown in rupees.</p> : null}
          {scope.ordered !== null ? <ShareBar label="Ordered" amount={scope.ordered} percent={scope.orderedPct} className="bg-slate-400" /> : null}
          <ShareBar label={words.done} amount={scope.done} percent={scope.donePct} className="bg-blue-600" />
          <ShareBar label={words.agreed} amount={scope.agreed} percent={scope.agreedPct} className="bg-emerald-600" />
          {scope.aheadPoints !== null ? (
            <p className={cn('flex items-center gap-1.5 text-xs', behind ? 'text-amber-700' : 'text-emerald-700')}>
              {behind ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              {scope.aheadPoints === 0 ? 'On plan' : `${Math.abs(scope.aheadPoints).toLocaleString('en-IN')} points ${behind ? 'behind' : 'ahead of'} the plan`}
            </p>
          ) : null}
        </>
      )}
    </ChartPanel>
  );
}

/** A small link in a sentence, to the page that puts right what it says. */
export function FixLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-emerald-700 hover:underline">
      {children}
    </Link>
  );
}
