'use client';

/**
 * The card a dashboard chart sits in. Kept apart from `dashboard-charts.tsx` so the dashboard can lay
 * out its panels without loading the chart library, which arrives in its own chunk.
 */

import Link from 'next/link';

import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';

/** Every dashboard chart is this tall, so two side by side end together and neither card is half empty. */
export const CHART_HEIGHT = 'h-64';

export function ChartPanel({ title, description, children, footer, aside, href, linkLabel = 'View all', bodyClassName, as: Heading = 'h2' }: { title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode; /** A short fact at the right of the title ("20 bills"). */ aside?: React.ReactNode; /** The page behind the panel. */ href?: string; linkLabel?: string; bodyClassName?: string; /** `h3` for a panel under a section title of its own. */ as?: 'h2' | 'h3' }) {
  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        {/* The page title is the one h1, so panels are h2. */}
        <Heading className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-800">
          {title}
          {description ? <InfoTip label={`About “${title}”`}>{description}</InfoTip> : null}
        </Heading>
        {aside || href ? (
          <div className="flex shrink-0 items-center gap-3 text-xs text-slate-500">
            {aside}
            {href ? (
              <Link href={href} className="font-medium text-emerald-700 hover:underline">
                {linkLabel}
              </Link>
            ) : null}
          </div>
        ) : null}
      </header>
      <div className={cn('flex-1 p-4', bodyClassName)}>{children}</div>
      {footer ? <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-xs text-slate-500">{footer}</div> : null}
    </section>
  );
}

/** Where a chart will be while its chunk loads: the chart's own height, so nothing below moves. */
export function ChartSkeleton({ className = CHART_HEIGHT }: { className?: string }) {
  return <div className={`${className} animate-pulse rounded-lg bg-slate-100`} aria-hidden="true" />;
}
