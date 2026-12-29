'use client';

/**
 * The pieces of the Project Dashboard: a panel for one module's figures, its lines, and the cards of
 * Supply, Civil and Erection. The panel frame, the figure strip and the money format are the app's.
 */

import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import type { ReactNode } from 'react';

import { ChartPanel } from '@/components/bill-tracking/chart-panel';
import { Amount, BtError, percentText } from '@/components/bill-tracking/bt-ui';
import { Skeleton } from '@/components/ui/skeleton';
import type { Part } from '@/lib/project-dashboard/figures';
import type { ScopeStatus } from '@/lib/project-dashboard/scopes';
import { cn } from '@/lib/utils';

import type { Loaded } from './api';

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

export interface FigureLine {
  label: string;
  value: ReactNode;
  /** A short fact after the label: "3 requests". */
  note?: string;
  tone?: 'danger' | 'warning' | 'good';
}

const TONE = { danger: 'text-rose-700', warning: 'text-amber-700', good: 'text-emerald-700' } as const;

export function FigureLines({ lines }: { lines: readonly (FigureLine | null | false)[] }) {
  return (
    <dl className="space-y-1.5 text-sm">
      {lines.map((line) =>
        line ? (
          <div key={line.label} className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0">
              {line.label}
              {line.note ? <span className="ml-1 text-xs text-muted-foreground">({line.note})</span> : null}
            </dt>
            <dd className={cn('shrink-0 text-right font-semibold tabular-nums', line.tone && TONE[line.tone])}>{line.value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

/** A heading inside a panel that holds two modules' figures. */
function PartTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">{children}</h3>;
}

/** One part of a panel: its figures, the right it takes, or a word about rows left out. */
export function PartView<T>({ part, title, children }: { part: Part<T>; title?: string; children: (figures: T) => ReactNode }) {
  return (
    <div>
      {title ? <PartTitle>{title}</PartTitle> : null}
      {part.state === 'closed' ? (
        <Closed needs={part.needs} />
      ) : (
        <>
          {children(part.figures)}
          {part.leftOut > 0 ? <p className="mt-2 text-xs text-amber-700">{part.leftOut.toLocaleString('en-IN')} more record{part.leftOut === 1 ? ' is' : 's are'} not open to you, so not counted here.</p> : null}
        </>
      )}
    </div>
  );
}

/** A panel whose section is on its way, failed, or here. */
export function SectionPanel<T>({ title, description, href, linkLabel, section, onRetry, children }: { title: string; description?: string; href?: string; linkLabel?: string; section: Loaded<T>; onRetry: () => void; children: (data: T) => ReactNode }) {
  return (
    <ChartPanel title={title} description={description} href={href} linkLabel={linkLabel} bodyClassName="space-y-4">
      {section.data ? (
        <>
          {section.error ? <BtError message={`Not refreshed: ${section.error}`} onRetry={onRetry} /> : null}
          {children(section.data)}
        </>
      ) : section.error ? (
        <BtError message={section.error} onRetry={onRetry} />
      ) : (
        <div className="space-y-2.5" role="status" aria-label={`Loading ${title}`}>
          {[0, 1, 2, 3].map((line) => (
            <Skeleton key={line} className="h-4 w-full" />
          ))}
        </div>
      )}
    </ChartPanel>
  );
}

/* ── Supply, Civil and Erection ──────────────────────────────────────────────────────────────── */

const SCOPE_WORDS = {
  supply: { title: 'Supply', done: 'Received at site', agreed: 'Accepted by the client' },
  civil: { title: 'Civil', done: 'Work done', agreed: 'Certified by the client' },
  erection: { title: 'Erection', done: 'Work done', agreed: 'Certified by the client' },
} as const;

function ShareBar({ label, amount, percent, className }: { label: string; amount: number; percent: number | null; className: string }) {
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

/** The small link under a panel's part, to the page that puts right what it says. */
export function FixLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-emerald-700 hover:underline">
      {children}
    </Link>
  );
}
