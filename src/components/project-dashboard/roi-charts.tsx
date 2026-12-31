'use client';

/** The ROI page's charts, one measure each. In their own file so the chart library loads after the figures. */

import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_HEIGHT } from '@/components/bill-tracking/chart-panel';
import { useBtPalette } from '@/components/bill-tracking/dashboard-charts';
import { chartChrome } from '@/components/ui/chart';
import { monthLabel } from '@/lib/bill-tracking/calculations';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';
import type { RoiMonth } from '@/lib/project-dashboard/roi';

const axisMoney = (value: number) => formatINRCompact(Number(value)).replace(' ', '\u00a0').replace('₹', '');
const labelled = (months: readonly RoiMonth[]) => months.map((month) => ({ ...month, label: monthLabel(month.month) }));

export function MonthBars({ months, of, name, tone }: { months: readonly RoiMonth[]; of: 'balance' | 'interest'; name: string; tone: 'billing' | 'outstanding' }) {
  const palette = useBtPalette();
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={`${name}, month by month`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={labelled(months)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(value) => formatINR(Number(value))} />
          <Bar dataKey={of} name={name} fill={palette[tone]} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RoiLine({ months }: { months: readonly RoiMonth[] }) {
  const palette = useBtPalette();
  return (
    <div className={CHART_HEIGHT} role="img" aria-label="ROI so far, month by month">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={labelled(months)} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={(value) => `${Number(value).toLocaleString('en-IN')}%`} width={56} />
          <ReferenceLine y={0} stroke={chartChrome.axis} />
          <Tooltip {...chartChrome.tooltip} formatter={(value) => `${Number(value).toFixed(1)}%`} />
          <Line type="linear" dataKey="roiPct" name="ROI so far" stroke={palette.collection} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
