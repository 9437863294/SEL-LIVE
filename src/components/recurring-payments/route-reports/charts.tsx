'use client';

/** The two charts of these reports. Every figure they draw is also in a table or list beside them. */

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartChrome } from '@/components/ui/chart';
import { currency } from '@/lib/recurring-payments';
import { inrShort } from '@/lib/recurring-payments-analytics';
import { RpEmpty, RpLegend, RpTooltipBox, rpAxis, rpMoneyTick, useRpSeries } from '../rp-ui';
import type { ForecastLine } from './forecast';

export interface MonthPoint {
  key: string;
  label: string;
  title: string;
  amount: number;
  count: number;
}

const MAX_LABELLED = 12;

/** One bar a month. */
export function MonthBars({ points, name, empty }: { points: MonthPoint[]; name: string; empty: string }) {
  const series = useRpSeries();
  if (!points.some((point) => point.count > 0)) return <RpEmpty>{empty}</RpEmpty>;
  return (
    <div className="h-60" role="img" aria-label={`${name} by month: ${points.map((point) => `${point.title} ${currency(point.amount)}`).join(', ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke={chartChrome.grid} />
          <XAxis dataKey="label" {...rpAxis} interval="preserveStartEnd" minTickGap={8} />
          <YAxis {...rpAxis} tickFormatter={rpMoneyTick} width={62} />
          <Tooltip
            cursor={chartChrome.cursor}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as MonthPoint | undefined;
              if (!active || !point) return null;
              return <RpTooltipBox title={point.title} rows={[{ label: name, value: currency(point.amount), color: series.blue, strong: true }, { label: 'Bills', value: String(point.count) }]} />;
            }}
          />
          <Bar dataKey="amount" name={name} fill={series.blue} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
            {points.length <= MAX_LABELLED && (
              <LabelList dataKey="amount" position="top" fontSize={10} fill={chartChrome.axis} formatter={(value: number) => (value ? inrShort(value) : '')} className="max-sm:hidden" />
            )}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Stacked by how sure the amount is: bills in hand at the foot, estimates on top. */
export function ForecastBars({ lines, empty }: { lines: readonly ForecastLine[]; empty: string }) {
  const series = useRpSeries();
  const parts = [
    { key: 'billed', label: 'Bill in hand', color: series.blue },
    { key: 'fixed', label: 'Fixed amount', color: series.orange },
    { key: 'estimated', label: 'Estimated', color: series.aqua },
  ] as const;
  if (!lines.some((line) => line.total > 0)) return <RpEmpty>{empty}</RpEmpty>;
  return (
    <div className="space-y-3">
      <RpLegend items={parts.map(({ label, color }) => ({ label, color }))} />
      <div className="h-64" role="img" aria-label={`To pay: ${lines.map((line) => `${line.label} ${currency(line.total)}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={[...lines]} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={chartChrome.grid} />
            <XAxis dataKey="short" {...rpAxis} interval="preserveStartEnd" minTickGap={8} />
            <YAxis {...rpAxis} tickFormatter={rpMoneyTick} width={62} />
            <Tooltip
              cursor={chartChrome.cursor}
              content={({ active, payload }) => {
                const line = payload?.[0]?.payload as ForecastLine | undefined;
                if (!active || !line) return null;
                return (
                  <RpTooltipBox
                    title={line.label}
                    rows={[
                      ...parts.map((part) => ({ label: part.label, value: currency(line[part.key]), color: part.color })),
                      { label: 'Total', value: currency(line.total), strong: true },
                      ...(line.notRaised > 0 ? [{ label: 'Of it, not raised yet', value: currency(line.notRaised) }] : []),
                    ]}
                  />
                );
              }}
            />
            {parts.map((part, index) => (
              // The card-coloured edge keeps two stacked parts apart where their colours meet.
              <Bar key={part.key} dataKey={part.key} name={part.label} stackId="due" fill={part.color} stroke={chartChrome.surface} strokeWidth={1} maxBarSize={44} isAnimationActive={false}>
                {index === parts.length - 1 && lines.length <= MAX_LABELLED + 1 && (
                  <LabelList dataKey="total" position="top" fontSize={10} fill={chartChrome.axis} formatter={(value: number) => (value ? inrShort(value) : '')} className="max-sm:hidden" />
                )}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
