'use client';

/**
 * One day's timeline (§10): a strip to scale, and the list beneath it.
 *
 * They answer different questions. The strip shows the shape of the day, with every spell at the
 * hour it happened and the hours nobody recorded left visibly empty; the list is what somebody
 * reads when they are checking a particular hour, so it is grouped by the hour.
 */

import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { formatSeconds, type ActivityClassification, type TimelineEntry } from '@/lib/windows-agent';
import { layoutTimeline, matchesFilter, timelineByHour, type TimelineFilter, type TimelineHour } from '@/lib/windows-agent-timeline';
import { CategoryBadge, ClockTime, EmptyRows } from './ui';

const LOOK: Record<ActivityClassification, { colour: string; name: string }> = {
  ACTIVE: { colour: 'bg-emerald-500', name: 'Active' },
  IDLE: { colour: 'bg-amber-400', name: 'Idle' },
  EXTENDED_IDLE: { colour: 'bg-orange-400', name: 'Extended idle' },
  LOCKED: { colour: 'bg-slate-400', name: 'Locked' },
  OFFLINE: { colour: 'bg-violet-400', name: 'Offline' },
};
const lookOf = (classification: ActivityClassification) => LOOK[classification] ?? LOOK.OFFLINE;

/** Hatched, so an absence of a record does not read as one more state. */
const HATCH = { backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 4px, rgba(100, 116, 139, 0.35) 4px 5px)' };

const HOUR_LABEL = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' });
const hourLabel = (at: number) => HOUR_LABEL.format(new Date(at));

const FILTERS: { value: TimelineFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'IDLE', label: 'Idle' },
  { value: 'LOCKED', label: 'Locked' },
];

/** Past this many rows the hours start folded: the day is read by the hour, then opened. */
const OPEN_UP_TO = 30;

export function DayTimeline({ entries }: { entries: TimelineEntry[] }) {
  const layout = useMemo(() => layoutTimeline(entries), [entries]);
  const [filter, setFilter] = useState<TimelineFilter>('ALL');
  /** The hours somebody opened or closed themselves; null leaves it to the length of the list. */
  const [chosen, setChosen] = useState<ReadonlySet<number> | null>(null);
  const hours = useMemo(() => timelineByHour(entries, filter), [entries, filter]);

  if (!layout) return <EmptyRows title="No activity recorded" />;

  const rowCount = hours.reduce((sum, hour) => sum + hour.rows.length, 0);
  const open: ReadonlySet<number> = chosen ?? new Set(rowCount <= OPEN_UP_TO ? hours.map((hour) => hour.at) : []);
  const allOpen = hours.every((hour) => open.has(hour.at));
  const states = (Object.keys(LOOK) as ActivityClassification[]).filter((state) => layout.spells.some(({ entry }) => entry.classification === state));

  return (
    <div className="min-w-0 space-y-4">
      <div className="min-w-0">
        <div className="relative h-7 w-full overflow-hidden rounded-md bg-muted" role="img" aria-label={`From ${hourLabel(layout.start)} to ${hourLabel(layout.end)}: ${layout.spells.length} stretches of activity. The list below has each one.`}>
          {layout.gaps.map(({ gap, leftPercent, widthPercent }) => (
            <div key={`gap-${gap.startedAt}`} className="absolute inset-y-0" style={{ left: `${leftPercent}%`, width: `${widthPercent}%`, ...HATCH }} title={`Nothing recorded, ${formatSeconds(gap.durationSeconds)}`} />
          ))}
          {layout.spells.map(({ entry, leftPercent, widthPercent }, index) => (
            <div
              key={`${entry.startedAt}-${index}`}
              className={cn('absolute inset-y-0', lookOf(entry.classification).colour)}
              style={{ left: `${leftPercent}%`, width: `${widthPercent}%`, minWidth: 1 }}
              title={`${entry.label}, ${formatSeconds(entry.durationSeconds)}`}
            />
          ))}
        </div>
        <div className="relative mt-1 h-4 text-[11px] text-muted-foreground" aria-hidden>
          {layout.hours.map(({ at, leftPercent }, index) => (
            <span
              key={at}
              className={cn('absolute whitespace-nowrap tabular-nums', index === 0 ? '' : leftPercent > 96 ? '-translate-x-full' : '-translate-x-1/2')}
              style={{ left: `${leftPercent}%` }}
            >
              {hourLabel(at)}
            </span>
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {states.map((state) => (
            <li key={state} className="flex items-center gap-1.5">
              <span className={cn('h-2.5 w-2.5 rounded-sm', LOOK[state].colour)} aria-hidden />
              {LOOK[state].name}
            </li>
          ))}
          {layout.gaps.length ? (
            <li className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-muted" style={HATCH} aria-hidden />
              Nothing recorded
            </li>
          ) : null}
        </ul>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="grid w-full grid-cols-4 gap-1.5 sm:flex sm:w-auto" role="group" aria-label="Show">
          {FILTERS.map(({ value, label }) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={filter === value ? 'default' : 'outline'}
              aria-pressed={filter === value}
              className="min-w-0 px-2 sm:px-3"
              disabled={value !== 'ALL' && !entries.some((entry) => matchesFilter(entry, value))}
              onClick={() => {
                setFilter(value);
                setChosen(null);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        {hours.length > 1 ? (
          <Button type="button" size="sm" variant="ghost" className="sm:ml-auto" onClick={() => setChosen(new Set(allOpen ? [] : hours.map((hour) => hour.at)))}>
            {allOpen ? 'Close every hour' : 'Open every hour'}
          </Button>
        ) : null}
      </div>

      <div className="divide-y overflow-hidden rounded-lg border">
        {hours.map((hour) => (
          <HourGroup
            key={hour.at}
            hour={hour}
            open={open.has(hour.at)}
            onOpenChange={(next) => {
              const changed = new Set(open);
              if (next) changed.add(hour.at);
              else changed.delete(hour.at);
              setChosen(changed);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function HourGroup({ hour, open, onOpenChange }: { hour: TimelineHour; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <button type="button" className="flex w-full min-w-0 items-center gap-3 bg-muted/40 px-3 py-2 text-left text-sm hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', !open && '-rotate-90')} aria-hidden />
          <span className="shrink-0 font-semibold tabular-nums">
            {hourLabel(hour.at)} to {hourLabel(hour.at + 3_600_000)}
          </span>
          <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
            {hour.spells} {hour.spells === 1 ? 'entry' : 'entries'}
            {hour.activeSeconds > 0 ? `, ${formatSeconds(hour.activeSeconds)} active` : ''}
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y border-t">
          {hour.rows.map((row, index) => {
            const gap = row.kind === 'gap';
            const look = gap ? null : lookOf(row.entry.classification);
            return (
              <li key={`${row.at}-${index}`} className="flex min-w-0 items-center gap-3 px-3 py-1.5 text-sm">
                <span className="w-[4.5rem] shrink-0 text-muted-foreground">
                  <ClockTime value={new Date(row.at)} />
                </span>
                <span
                  className={cn('h-2.5 w-2.5 shrink-0 rounded-sm', look ? look.colour : 'bg-muted')}
                  style={gap ? HATCH : undefined}
                  role="img"
                  aria-label={look?.name ?? 'Nothing recorded'}
                  title={look?.name ?? 'Nothing recorded'}
                />
                <span className={cn('min-w-0 flex-1 truncate', gap && 'text-muted-foreground')} title={gap ? undefined : row.entry.label}>
                  {gap ? 'Nothing recorded' : row.entry.label}
                </span>
                {gap ? null : <CategoryBadge category={row.entry.category} className="hidden sm:inline-flex" />}
                <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">{formatSeconds(gap ? row.gap.durationSeconds : row.entry.durationSeconds)}</span>
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
