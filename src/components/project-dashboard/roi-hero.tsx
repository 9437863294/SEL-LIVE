'use client';

/** The top of a project's ROI: the return, how it stands, where it is going, and how it comes about. */

import dynamic from 'next/dynamic';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

import { Amount } from '@/components/bill-tracking/bt-ui';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { percentWords } from '@/lib/project-dashboard/roi-figures';
import { pointsText, roiNow, roiStanding } from '@/lib/project-dashboard/roi-insights';
import { againstWords, noReturnText, pctText, type RoiFigures } from '@/lib/project-dashboard/roi-settings';
import { cn } from '@/lib/utils';

const THIS_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const ReturnBridge = dynamic(() => import('./roi-charts').then((module) => module.ReturnBridge), { ssr: false, loading: () => <Skeleton className="h-56 w-full rounded-lg" /> });

/** Where the return was at the end of last month, and which way it has gone. */
function Trend({ now, before, isNew }: { now: number; before: number | null; /** The first money moved this month. */ isNew: boolean }) {
  if (before === null) return <span className="text-sm text-muted-foreground">{isNew ? 'It began this month' : 'There was no return to compare with last month'}</span>;
  const by = Math.round((now - before) * 10) / 10;
  const Icon = by > 0 ? ArrowUpRight : by < 0 ? ArrowDownRight : Minus;
  return (
    <span className={cn('inline-flex items-center gap-1 text-sm font-medium', by > 0 ? 'text-emerald-700' : by < 0 ? 'text-rose-700' : 'text-muted-foreground')}>
      <Icon className="h-4 w-4" aria-hidden="true" />
      {by === 0 ? 'The same as last month' : `${by > 0 ? 'Up' : 'Down'} ${pointsText(by)} since last month`}
    </span>
  );
}

function Target({ now, target, isReached }: { now: number; target: number; isReached: boolean }) {
  const apart = Math.round(Math.abs(now - target) * 10) / 10;
  const share = Math.min(100, Math.max(0, (now / target) * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium">Target {pctText(target)}</span>
        <span className="text-muted-foreground">{!apart ? (isReached ? 'Reached' : 'Almost there') : isReached ? `${pointsText(apart)} above` : `${pointsText(apart)} to go`}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label="ROI against the target" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(target, Math.max(0, now))}>
        <div className={cn('h-full rounded-full', isReached ? 'bg-emerald-600' : 'bg-amber-500')} style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

export function RoiHero({ roi }: { roi: RoiFigures }) {
  const { statement, rules } = roi;
  const now = roiNow(roi);
  const standing = roiStanding(roi);
  const left = statement.after;
  return (
    <section aria-label="Return on investment" className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex min-w-0 flex-col justify-center gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            {statement.isCharged ? 'ROI after interest' : 'ROI'}
            <InfoTip label="About ROI">
              Received less spent{statement.isCharged ? ' and the interest on the bank’s CC money' : ''}, as a percentage of {againstWords(rules, statement.isCharged)}. Received is the client’s payments verified in Bill Tracking, with GST and after their deductions. Spent is what Daily Requisition has paid.
            </InfoTip>
          </h2>
          <StatusBadge tone={standing.tone}>{standing.text}</StatusBadge>
        </div>
        <p className={cn('text-4xl font-extrabold leading-none tracking-tight tabular-nums sm:text-5xl', now === null && 'text-2xl text-muted-foreground sm:text-2xl', now !== null && now < 0 && 'text-rose-600')}>{now === null ? noReturnText(rules.against) : percentWords(now)}</p>
        {now !== null ? (
          <>
            <Trend now={now} before={statement.roiLastMonth} isNew={statement.since?.slice(0, 7) === THIS_MONTH.format(new Date()).slice(0, 7)} />
            <p className="text-sm text-muted-foreground">
              <Amount value={left} compact signed className="font-semibold text-foreground" /> {left < 0 ? 'still to come back' : 'left'}, on <Amount value={statement.base} compact className="font-semibold text-foreground" /> {rules.against === 'spent' ? 'spent' : rules.against === 'cost' ? 'spent with interest' : rules.against === 'flow' ? 'of cash flow' : 'of CC in use'}
            </p>
            {rules.target !== null ? <Target now={now} target={rules.target} isReached={standing.text === 'On target'} /> : null}
          </>
        ) : null}
      </div>
      <div className="min-w-0 border-t border-border/60 p-3 sm:p-4 lg:border-l lg:border-t-0">
        <ReturnBridge received={statement.received} spent={statement.spent} interest={statement.isCharged ? statement.interest : 0} left={left} />
      </div>
    </section>
  );
}
