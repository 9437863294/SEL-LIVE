'use client';

/**
 * The module's day-by-day charts, in the frame and palette the app's newest dashboards share. One
 * bar a day; a day with nothing recorded keeps its place on the axis, empty.
 */

import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { AXIS_TICK, ChartCard, EmptyChart, LegendItem, SrTable, TooltipBox, hovered, useSeries } from '@/components/application-update-status/charts';
import { chartChrome } from '@/components/ui/chart';
import { axisTicks } from '@/lib/server-monitoring/format';
import { formatSeconds } from '@/lib/windows-agent';
import { dayLabel } from './ui';

const HEIGHT = 220;
const SHORT_DAY = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const shortDay = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : SHORT_DAY.format(date);
};

interface Part {
  label: string;
  colour: string;
}
interface Row {
  day: string;
  label: string;
  values: number[];
}

/** One stacked bar a day. `format` is for the tooltip and the table, `axis` for the scale. */
function DayBars({ title, info, parts, rows, format, axis, empty }: { title: string; info?: ReactNode; parts: Part[]; rows: Row[]; format: (value: number) => string; axis: (value: number) => string; empty: string }) {
  const any = rows.some((row) => row.values.some((value) => value > 0));
  const ticks = axisTicks(Math.max(0, ...rows.map((row) => row.values.reduce((all, value) => all + value, 0))), true);
  return (
    <ChartCard title={title} info={info} legend={any ? parts.map((part) => <LegendItem key={part.label} color={part.colour} label={part.label} />) : null}>
      {!any ? (
        <EmptyChart note={empty} height={HEIGHT} />
      ) : (
        <div style={{ height: HEIGHT }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={rows.length > 40 ? 1 : 4}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} interval="preserveStartEnd" minTickGap={20} />
              <YAxis domain={[0, ticks[ticks.length - 1]]} ticks={ticks} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} width={48} tickFormatter={axis} />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const row = hovered<Row>(active, payload);
                  return row ? <TooltipBox title={dayLabel(row.day)} rows={parts.map((part, i) => ({ label: part.label, value: format(row.values[i]), color: part.colour }))} /> : null;
                }}
              />
              {parts.map((part, index) => (
                <Bar
                  key={part.label}
                  name={part.label}
                  dataKey={(row: Row) => row.values[index]}
                  stackId="day"
                  maxBarSize={28}
                  fill={part.colour}
                  stroke={chartChrome.surface}
                  strokeWidth={rows.length > 60 ? 0 : 1}
                  radius={index === parts.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <SrTable caption={title} headers={['Day', ...parts.map((part) => part.label)]} rows={rows.map((row) => [dayLabel(row.day), ...row.values.map(format)])} />
    </ChartCard>
  );
}

const HOUR = 3600;

/** How each day divided: active, idle and locked hours. The three add up to the time signed in. */
export function DailyHoursChart({ title, info, days }: { title: string; info?: ReactNode; days: { day: string; activeSeconds: number; idleSeconds: number; lockedSeconds: number }[] }) {
  const palette = useSeries();
  return (
    <DayBars
      title={title}
      info={info}
      parts={[
        { label: 'Active', colour: palette.s3 },
        { label: 'Idle', colour: palette.s4 },
        { label: 'Locked', colour: chartChrome.axis },
      ]}
      // In hours, so the scale falls on whole ones.
      rows={days.map((entry) => ({ day: entry.day, label: shortDay(entry.day), values: [entry.activeSeconds, entry.idleSeconds, entry.lockedSeconds].map((value) => value / HOUR) }))}
      format={(value) => formatSeconds(value * HOUR)}
      axis={(value) => `${value.toLocaleString('en-IN')}h`}
      empty="No activity recorded in this period"
    />
  );
}

/** How many people signed in each day, and how many of them after the expected start. */
export function DailyPeopleChart({ title, info, days }: { title: string; info?: ReactNode; days: { day: string; onTime: number; late: number }[] }) {
  const palette = useSeries();
  const whole = (value: number) => value.toLocaleString('en-IN');
  return (
    <DayBars
      title={title}
      info={info}
      parts={[
        { label: 'On time', colour: palette.s1 },
        { label: 'Late start', colour: palette.s2 },
      ]}
      rows={days.map((entry) => ({ day: entry.day, label: shortDay(entry.day), values: [entry.onTime, entry.late] }))}
      format={whole}
      axis={whole}
      empty="Nobody signed in during this period"
    />
  );
}
