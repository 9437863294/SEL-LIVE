'use client';

/**
 * The drawn parts of the dashboard: a view switch, bars that carry their figures in text, and the
 * money-out chart. What they show is worked out in `figures.ts`.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Rectangle, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartChrome } from '@/components/ui/chart';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { currency } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import { RpEmpty, RpTooltipBox, rpAxis, rpMoneyTick, useRpSeries } from '../rp-ui';
import { plural, type PeriodMoney } from './figures';

/** A switch between views of one panel or table. */
export function ViewSwitch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-0.5 rounded-md bg-muted p-0.5 print:hidden">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              'whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on && 'bg-card text-foreground shadow-sm',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A filter's picker. `all` is the first choice's label; leave it out where there is no "all". */
export function FilterSelect({
  id,
  label,
  value,
  all,
  options,
  onChange,
  className,
}: {
  id?: string;
  label: string;
  value: string;
  all?: string;
  options: ReadonlyArray<string | { value: string; label: string }>;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className={cn('text-left', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {all && <SelectItem value="all">{all}</SelectItem>}
        {options.map((option) => {
          const { value: key, label: text } = typeof option === 'string' ? { value: option, label: option } : option;
          return (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/* ── bars in rows ───────────────────────────────────────────────────────────────────────────── */

export interface BarSegment {
  value: number;
  color: string;
}

export interface BarRowItem {
  id: string;
  name: string;
  /** Beside the name, muted: "12 payments". */
  note?: string;
  /** At the row's end. */
  figure: ReactNode;
  /** Opens the rows behind the figure. */
  href?: string;
  segments: BarSegment[];
}

/**
 * Rows in a fixed order (days ahead, workflow steps, ages), each a name, a figure and one bar made of
 * parts. `RpBarList` is for ranked names; this is for rows whose order means something.
 */
export function BarRows({ rows, longest }: { rows: readonly BarRowItem[]; longest: number }) {
  const whole = Math.max(1, longest);
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.id} className="text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate" title={row.note ? `${row.name}: ${row.note}` : row.name}>
              {row.href ? (
                <Link href={row.href} className="font-medium hover:underline">
                  {row.name}
                </Link>
              ) : (
                <span className="font-medium">{row.name}</span>
              )}
              {row.note && <span className="ml-1.5 text-xs text-muted-foreground">{row.note}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{row.figure}</span>
          </div>
          <div className="mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            {row.segments.map((segment) =>
              segment.value > 0 ? <div key={segment.color} className="h-full min-w-[2px] rounded-sm" style={{ width: `${(segment.value / whole) * 100}%`, backgroundColor: segment.color }} /> : null,
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** "3 late", with an icon so the colour is not the only signal. */
export function LateMark({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="ml-2 inline-flex items-center gap-1 font-semibold text-rose-700">
      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      {count.toLocaleString('en-IN')} late
    </span>
  );
}

/* ── money out ──────────────────────────────────────────────────────────────────────────────── */

/**
 * What was raised against what was paid, period by period, then what the masters will still raise.
 * The periods ahead stand on a tinted band and their cycles are grey, so a month that has not come
 * is never read as one in which nothing was paid.
 */
export function MoneyOutChart({ data, unit }: { data: PeriodMoney[]; unit: 'month' | 'year' }) {
  const series = useRpSeries();
  const ahead = data.filter((period) => period.phase === 'ahead');
  if (!data.some((period) => period.raised || period.paid || period.planned)) return <RpEmpty className="min-h-64">No payments fall in this period.</RpEmpty>;
  return (
    <>
      <div className="h-64" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
            <CartesianGrid stroke={chartChrome.grid} vertical={false} />
            {ahead.length > 0 && (
              <ReferenceArea
                x1={ahead[0].label}
                x2={ahead[ahead.length - 1].label}
                fill="hsl(var(--muted))"
                fillOpacity={0.6}
                ifOverflow="extendDomain"
                label={{ value: 'Ahead', position: 'insideTop', fontSize: 10, fill: chartChrome.axis }}
              />
            )}
            <XAxis dataKey="label" {...rpAxis} interval="preserveStartEnd" minTickGap={4} />
            <YAxis {...rpAxis} width={64} tickFormatter={rpMoneyTick} />
            <Tooltip
              cursor={chartChrome.cursor}
              content={({ active, payload }) => {
                const period = active ? (payload?.[0]?.payload as PeriodMoney | undefined) : undefined;
                if (!period) return null;
                return (
                  <RpTooltipBox
                    title={period.label}
                    rows={[
                      { label: `Billed or expected (${period.raisedCount})`, value: currency(period.raised), color: series.blue, strong: true },
                      { label: 'Paid', value: currency(period.paid), color: series.aqua },
                      ...(period.withheld ? [{ label: 'TDS and deductions', value: currency(period.withheld) }] : []),
                      ...(period.owed ? [{ label: 'Still owed', value: currency(period.owed) }] : []),
                      ...(period.plannedCount ? [{ label: `Not raised yet (${period.plannedCount})`, value: currency(period.planned), color: series.muted }] : []),
                    ]}
                  />
                );
              }}
            />
            <Bar
              dataKey="raised"
              stackId="due"
              fill={series.blue}
              maxBarSize={22}
              isAnimationActive={false}
              // The rounded end goes on whichever part is on top of the stack.
              shape={(props: unknown) => {
                const bar = props as { payload: PeriodMoney };
                return <Rectangle {...bar} radius={bar.payload.planned ? 0 : [4, 4, 0, 0]} />;
              }}
            />
            <Bar dataKey="planned" stackId="due" fill={series.muted} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="paid" fill={series.aqua} maxBarSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Money out by {unit}</caption>
        <thead>
          <tr>
            <th scope="col">{unit === 'month' ? 'Month' : 'Financial year'}</th>
            <th scope="col">Billed or expected</th>
            <th scope="col">Paid</th>
            <th scope="col">Still owed</th>
            <th scope="col">Not raised yet</th>
          </tr>
        </thead>
        <tbody>
          {data.map((period) => (
            <tr key={period.key}>
              <th scope="row">{period.label}</th>
              <td>{`${currency(period.raised)}, ${plural(period.raisedCount, 'payment')}`}</td>
              <td>{currency(period.paid)}</td>
              <td>{currency(period.owed)}</td>
              <td>{`${currency(period.planned)}, ${plural(period.plannedCount, 'cycle')}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
