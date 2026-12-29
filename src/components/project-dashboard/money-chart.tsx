'use client';

/**
 * Billed, received and spent each month, on one rupee axis. In its own file so the chart library
 * loads after the figures. The colours are Bill Tracking's validated three, in their fixed order.
 */

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_HEIGHT } from '@/components/bill-tracking/chart-panel';
import { useBtPalette } from '@/components/bill-tracking/dashboard-charts';
import { chartChrome } from '@/components/ui/chart';
import { monthLabel } from '@/lib/bill-tracking/calculations';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';
import type { MoneyMonth } from '@/lib/project-dashboard/attention';

const axisMoney = (value: number) => formatINRCompact(Number(value)).replace(' ', '\u00a0').replace('₹', '');

export function MoneyChart({ data }: { data: MoneyMonth[] }) {
  const palette = useBtPalette();
  const knowsBills = data.some((point) => point.billed !== null);
  const knowsSpending = data.some((point) => point.spent !== null);
  if (!data.some((point) => point.billed || point.received || point.spent)) {
    return <p className={`${CHART_HEIGHT} flex items-center justify-center text-center text-sm text-muted-foreground`}>Nothing in the last twelve months.</p>;
  }
  const rows = data.map((point) => ({ ...point, label: monthLabel(point.month).replace(/ \d{4}$/, '') }));
  return (
    <div className={CHART_HEIGHT} role="img" aria-label="Billed, received and spent each month">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(value) => formatINR(Number(value))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {knowsBills ? <Bar dataKey="billed" name="Billed (net)" fill={palette.billing} radius={[4, 4, 0, 0]} maxBarSize={18} /> : null}
          {knowsBills ? <Bar dataKey="received" name="Received" fill={palette.collection} radius={[4, 4, 0, 0]} maxBarSize={18} /> : null}
          {knowsSpending ? <Bar dataKey="spent" name="Spent" fill={palette.outstanding} radius={[4, 4, 0, 0]} maxBarSize={18} /> : null}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
