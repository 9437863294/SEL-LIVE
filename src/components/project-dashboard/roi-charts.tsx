'use client';

/** The ROI page's charts, one measure each. In their own file so the chart library loads after the figures. */

import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_HEIGHT } from '@/components/bill-tracking/chart-panel';
import { useBtPalette } from '@/components/bill-tracking/dashboard-charts';
import { chartChrome } from '@/components/ui/chart';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';
import type { Period, RoiPeriod } from '@/lib/project-dashboard/roi';
import { periodName } from '@/lib/project-dashboard/roi-figures';

const axisMoney = (value: number) => formatINRCompact(Number(value)).replace(' ', '\u00a0').replace('₹', '');
/** The axis has the short name; the whole one is in the tooltip. */
const named = (rows: readonly RoiPeriod[], by: Period) => rows.map((row) => ({ ...row, label: periodName(row, by, false), whole: periodName(row, by) }));
const wholeName = (_: unknown, points: readonly { payload?: { whole?: string } }[] | undefined) => points?.[0]?.payload?.whole ?? '';

export function PeriodBars({ rows, by, of, name, tone }: { rows: readonly RoiPeriod[]; by: Period; of: 'balance' | 'interest'; name: string; tone: 'billing' | 'outstanding' }) {
  const palette = useBtPalette();
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={`${name}, by ${by}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={named(rows, by)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} labelFormatter={wholeName} formatter={(value) => formatINR(Number(value))} />
          <Bar dataKey={of} name={name} fill={palette[tone]} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RoiLine({ rows, by }: { rows: readonly RoiPeriod[]; by: Period }) {
  const palette = useBtPalette();
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={`ROI so far, by ${by}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={named(rows, by)} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={(value) => `${Number(value).toLocaleString('en-IN')}%`} width={56} />
          <ReferenceLine y={0} stroke={chartChrome.axis} />
          <Tooltip {...chartChrome.tooltip} labelFormatter={wholeName} formatter={(value) => `${Number(value).toFixed(1)}%`} />
          <Line type="linear" dataKey="roiPct" name="ROI so far" stroke={palette.collection} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
