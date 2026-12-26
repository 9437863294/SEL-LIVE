'use client';

/**
 * The chart of an answer's table: columns (or a line, past two years of months) for time, ranked bars
 * for a comparison. One series, so one colour and no legend; the table beside it holds every figure.
 *
 * The blue is the app's checked chart blue, with its own step for a dark card
 * (`components/office-hub/charts.tsx` has the checks). Text and lines are theme colours.
 */

import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { shortValue, valueText, type ChartData, type ChartPoint } from '@/lib/app-data/views';
import { cn } from '@/lib/utils';

const AXIS = { fontSize: 11, fill: 'hsl(var(--muted-foreground))' } as const;
const LABEL = { fontSize: 11, fill: 'hsl(var(--foreground) / 0.8)' } as const;
const GRID = 'hsl(var(--border))';
const MARK = 'var(--answer-mark)';

/** More points than this read better as a line than as columns. */
const COLUMNS_MAX = 24;
/** A figure on every column only while they are few enough to read. */
const LABELS_MAX = 8;

const cut = (label: string, most: number) => (label.length > most ? `${label.slice(0, most - 1)}…` : label);

function Tip({ active, payload, data }: { active?: boolean; payload?: { payload: ChartPoint }[]; data: ChartData }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="max-w-64 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <p className="break-words font-semibold">{point.label}</p>
      <p className="tabular-nums">
        {data.measure.label}: {valueText(point.value, data.measure.type)}
        {point.share !== undefined ? ` (${point.share}%)` : ''}
      </p>
    </div>
  );
}

export function AnswerChart({ data, title, large = false }: { data: ChartData; title: string; large?: boolean }) {
  const { points, measure, dated } = data;
  const short = (value: number) => shortValue(value, measure.type);
  const spoken = `${title}: ${measure.label}. ${points.slice(0, 12).map((point) => `${point.label} ${valueText(point.value, measure.type)}`).join(', ')}${points.length > 12 ? ' and more' : ''}`;
  const tip = <Tooltip cursor={{ fill: 'hsl(var(--muted) / 0.6)' }} content={<Tip data={data} />} />;
  const nameWidth = large ? 220 : 116;
  const height = dated ? (large ? 420 : 200) : Math.max(large ? 260 : 120, points.length * (large ? 38 : 32) + 28);

  return (
    <div role="img" aria-label={spoken} className={cn('min-w-0 [--answer-mark:#2662d9] dark:[--answer-mark:#3b76e3]')}>
      <ResponsiveContainer width="100%" height={height}>
        {!dated ? (
          <BarChart data={points} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 0 }}>
            <CartesianGrid horizontal={false} stroke={GRID} />
            <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} tickFormatter={short} tickCount={large ? 6 : 3} allowDecimals={false} />
            <YAxis type="category" dataKey="label" width={nameWidth} tick={AXIS} axisLine={false} tickLine={false} interval={0} tickFormatter={(label: string) => cut(label, large ? 34 : 17)} />
            {tip}
            <Bar dataKey="value" fill={MARK} radius={[0, 4, 4, 0]} maxBarSize={24} isAnimationActive={false}>
              <LabelList dataKey="value" position="right" {...LABEL} formatter={short} />
            </Bar>
          </BarChart>
        ) : points.length > COLUMNS_MAX ? (
          <LineChart data={points} margin={{ top: 12, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={24} />
            <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={short} width={64} allowDecimals={false} />
            <Tooltip cursor={{ stroke: GRID }} content={<Tip data={data} />} />
            <Line type="linear" dataKey="value" stroke={MARK} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'hsl(var(--card))', strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        ) : (
          <BarChart data={points} margin={{ top: 18, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={8} />
            <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={short} width={64} allowDecimals={false} />
            {tip}
            <Bar dataKey="value" fill={MARK} radius={[4, 4, 0, 0]} maxBarSize={large ? 48 : 24} isAnimationActive={false}>
              {points.length <= (large ? 12 : LABELS_MAX) && <LabelList dataKey="value" position="top" {...LABEL} formatter={(value: number) => (value ? short(value) : '')} />}
            </Bar>
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
