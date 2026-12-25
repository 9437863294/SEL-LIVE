'use client';

/**
 * Charts of Server Monitoring, in the frame of Application Update Status (`ChartCard`, `TooltipBox`,
 * `SrTable`) and its palette. One axis each; a stretch without figures is a gap in the line, never a
 * zero. The previous period is dashed grey, a limit is a named dashed line.
 */

import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { AXIS_TICK, ChartCard, EmptyChart, LegendItem, SrTable, TooltipBox, hovered, useSeries } from '@/components/application-update-status/charts';
import { chartChrome } from '@/components/ui/chart';
import type { Point } from '@/lib/server-monitoring/aggregate';
import { NO_DATA, axisTicks, count, hourName, hoursName, percent, stretch, tick, weekdayName } from '@/lib/server-monitoring/format';
import type { Profile } from '@/lib/server-monitoring/peaks';
import { WEEKDAYS, type TimeRange } from '@/lib/server-monitoring/time';

const HEIGHT = 220;
type Colour = 's1' | 's2' | 's3' | 's4' | 'grey' | 'red';
const RED = '#d14343';

/** Anything measured over time: a point of a server, of a route, of a service. */
interface Timed {
  t: number;
}
export interface Series<T extends Timed = Point> {
  label: string;
  colour: Colour;
  value: (point: T) => number | null;
  /** Read from the period before, laid under this one. */
  previous?: boolean;
}
interface ChartProps<T extends Timed> {
  title: string;
  info?: ReactNode;
  range: TimeRange;
  rows: readonly T[];
  previousRows?: readonly T[];
  series: readonly Series<T>[];
  format: (value: number | null) => string;
  empty?: string;
}
interface Row {
  t: number;
  label: string;
  values: Array<number | null>;
}

function useColours(): (colour: Colour) => string {
  const palette = useSeries();
  return (colour) => (colour === 'grey' ? chartChrome.axis : colour === 'red' ? RED : palette[colour]);
}

function rowsOf<T extends Timed>({ range, rows, previousRows = [], series }: Pick<ChartProps<T>, 'range' | 'rows' | 'previousRows' | 'series'>): Row[] {
  const days = (range.to - range.from) / 86_400_000;
  return rows.map((point, i) => ({
    t: point.t,
    label: tick(point.t, range.grain, days),
    values: series.map((item) => {
      const source = item.previous ? previousRows[i] : point;
      return source ? item.value(source) : null;
    }),
  }));
}
/** An axis label stays on one line. */
const oneLine = (text: string) => text.replaceAll(' ', '\u00a0');
const holdsAnything = (rows: readonly Row[]) => rows.some((row) => row.values.some((value) => value !== null));

type Format = (value: number | null) => string;
type Named = ReadonlyArray<{ label: string; colour: Colour }>;
function Tip({ active, payload, range, series, format, colourOf }: { active?: boolean; payload?: unknown; range: TimeRange; series: Named; format: Format; colourOf: (colour: Colour) => string }) {
  const row = hovered<Row>(active, payload);
  if (!row) return null;
  return <TooltipBox title={stretch(row.t, range.grain)} rows={series.map((item, i) => ({ label: item.label, value: format(row.values[i]), color: colourOf(item.colour) }))} />;
}

const table = (title: string, range: TimeRange, series: Named, rows: readonly Row[], format: Format) => (
  <SrTable caption={title} headers={['Time', ...series.map((item) => item.label)]} rows={rows.map((row) => [stretch(row.t, range.grain), ...row.values.map((value) => (value === null ? NO_DATA : format(value)))])} />
);

export interface Limit {
  value: number;
  label: string;
}

export function TrendChart<T extends Timed = Point>({ limits = [], step = false, max, ...props }: ChartProps<T> & { limits?: readonly Limit[]; step?: boolean; max?: number }) {
  const { title, info, range, series, format, empty = 'No data in this period' } = props;
  const colourOf = useColours();
  const rows = rowsOf(props);
  const any = holdsAnything(rows);
  const highest = Math.max(0, ...rows.flatMap((row) => row.values.map((value) => value ?? 0)));
  // A limit far above the figures would press them flat; it is drawn once they come near it.
  const shown = limits.filter((limit) => limit.value <= highest * 2 || limit.value <= (max ?? 0));
  const top = Math.max(highest, ...shown.map((limit) => limit.value), max ?? 0);
  const ticks = axisTicks(top, step);
  // A single measured stretch between two gaps is no line; it gets a dot.
  const alone = (index: number, i: number) => rows[i]?.values[index] !== null && (rows[i - 1]?.values[index] ?? null) === null && (rows[i + 1]?.values[index] ?? null) === null;
  return (
    <ChartCard title={title} info={info} legend={any && series.length > 1 ? series.map((item) => <LegendItem key={item.label} color={colourOf(item.colour)} label={item.label} />) : null}>
      {!any ? (
        <EmptyChart note={empty} height={HEIGHT} />
      ) : (
        <div style={{ height: HEIGHT }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} interval="preserveStartEnd" minTickGap={28} />
              <YAxis domain={[0, ticks[ticks.length - 1]]} ticks={ticks} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} width={60} tickFormatter={(value: number) => oneLine(format(value))} />
              <Tooltip cursor={{ stroke: chartChrome.axis, strokeWidth: 1 }} content={({ active, payload }) => <Tip active={active} payload={payload} range={range} series={series} format={format} colourOf={colourOf} />} />
              {shown.map((limit) => (
                <ReferenceLine key={limit.label} y={limit.value} stroke={chartChrome.axis} strokeDasharray="5 4" strokeWidth={1.5} label={{ value: limit.label, position: limit.value >= ticks[ticks.length - 1] ? 'insideTopRight' : 'insideBottomRight', fontSize: 11, fill: chartChrome.axis }} />
              ))}
              {series.map((item, index) => (
                <Line
                  key={item.label}
                  name={item.label}
                  dataKey={(row: Row) => row.values[index]}
                  type={step ? 'stepAfter' : 'linear'}
                  stroke={colourOf(item.colour)}
                  strokeWidth={item.previous ? 1.5 : 2}
                  strokeDasharray={item.previous ? '4 4' : undefined}
                  dot={({ cx, cy, index: i, key }: { cx?: number; cy?: number; index?: number; key?: string }) => (alone(index, i ?? -1) && cy != null ? <circle key={key} cx={cx} cy={cy} r={3} fill={colourOf(item.colour)} /> : <g key={key} />)}
                  activeDot={{ r: 4, stroke: chartChrome.surface, strokeWidth: 2 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {table(title, range, series, rows, format)}
    </ChartCard>
  );
}

export function StackedChart<T extends Timed = Point>(props: ChartProps<T>) {
  const { title, info, range, series, format, empty = 'No data in this period' } = props;
  const colourOf = useColours();
  const rows = rowsOf(props);
  const any = holdsAnything(rows);
  return (
    <ChartCard title={title} info={info} legend={any && series.length > 1 ? series.map((item) => <LegendItem key={item.label} color={colourOf(item.colour)} label={item.label} />) : null}>
      {!any ? (
        <EmptyChart note={empty} height={HEIGHT} />
      ) : (
        <div style={{ height: HEIGHT }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={rows.length > 40 ? 1 : 4}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} interval="preserveStartEnd" minTickGap={28} />
              <YAxis allowDecimals={false} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} width={60} tickFormatter={(value: number) => oneLine(format(value))} />
              <Tooltip cursor={chartChrome.cursor} content={({ active, payload }) => <Tip active={active} payload={payload} range={range} series={series} format={format} colourOf={colourOf} />} />
              {series.map((item, index) => (
                <Bar
                  key={item.label}
                  name={item.label}
                  dataKey={(row: Row) => row.values[index]}
                  stackId="a"
                  maxBarSize={24}
                  fill={colourOf(item.colour)}
                  stroke={chartChrome.surface}
                  strokeWidth={rows.length > 60 ? 0 : 1}
                  radius={index === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {table(title, range, series, rows, format)}
    </ChartCard>
  );
}

/** Parts of a whole: a name, its amount and its share. */
export function ShareChart({ title, info, parts, format, of, empty = 'No data in this period' }: {
  title: string;
  info?: ReactNode;
  parts: ReadonlyArray<{ label: string; value: number | null; colour?: Colour }>;
  format: (value: number | null) => string;
  /** The whole, where only the largest parts are shown. Null where the parts overlap and make up no whole: no shares then. */
  of?: number | null;
  empty?: string;
}) {
  const colourOf = useColours();
  const known = parts.filter((part): part is typeof part & { value: number } => part.value !== null);
  const sum = known.reduce((all, part) => all + part.value, 0);
  const total = of ?? sum;
  const longest = of === null ? Math.max(0, ...known.map((part) => part.value)) : total;
  return (
    <ChartCard title={title} info={info}>
      {!sum ? (
        <EmptyChart note={known.length ? 'None in this period' : empty} height={HEIGHT} />
      ) : (
        <ul className="flex flex-col justify-center gap-4 py-2" style={{ minHeight: HEIGHT }}>
          {known.map((part) => (
            <li key={part.label} className="min-w-0">
              <div className="mb-1 flex min-w-0 items-baseline gap-3 text-xs">
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">{part.label}</span>
                <span className="font-semibold tabular-nums text-foreground">{format(part.value)}</span>
                {of === null ? null : <span className="w-14 text-right tabular-nums text-muted-foreground">{percent(part.value / total)}</span>}
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{ width: `${(part.value / longest) * 100}%`, minWidth: part.value ? 3 : 0, backgroundColor: colourOf(part.colour ?? 's1') }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

/** Five steps of one colour; the first still shows against the card. */
const STEPS = [0.12, 0.3, 0.5, 0.75, 1];

/** Mean requests an hour, for each hour of each weekday. */
export function LoadHeatmap({ title, info, profile, empty = 'No data yet', unit = 'requests an hour' }: { title: string; info?: ReactNode; profile: Pick<Profile, 'cells' | 'days'>; empty?: string; unit?: string }) {
  const colourOf = useColours();
  const [over, setOver] = useState<{ day: number; hour: number } | null>(null);
  const highest = Math.max(0, ...profile.cells.flat().map((value) => value ?? 0));
  const strength = (value: number) => STEPS[Math.min(STEPS.length - 1, Math.floor((value / (highest || 1)) * STEPS.length))];
  const value = over ? profile.cells[over.day][over.hour] : null;
  const reading = over ? `${weekdayName(over.day)}, ${hoursName(over.hour)}: ${value === null ? NO_DATA : `${count(value, value > 0 && value < 10 ? 1 : 0)} ${unit}`}` : 'Point at an hour to read it';
  return (
    <ChartCard
      title={title}
      info={info}
      legend={
        profile.days ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            Fewer
            {STEPS.map((opacity) => (
              <span key={opacity} aria-hidden="true" className="h-2.5 w-3.5 rounded-sm" style={{ backgroundColor: colourOf('s1'), opacity }} />
            ))}
            More
          </span>
        ) : null
      }
    >
      {!profile.days ? (
        <EmptyChart note={empty} height={HEIGHT} />
      ) : (
        <>
          <div className="min-w-0 overflow-x-auto pb-1" aria-hidden="true" onMouseLeave={() => setOver(null)}>
            <div className="grid min-w-[29rem] gap-0.5" style={{ gridTemplateColumns: '2.25rem repeat(24, minmax(0, 1fr))' }}>
              {profile.cells.map((hours, day) => (
                <div key={day} className="contents">
                  <span className="self-center text-[11px] text-muted-foreground">{WEEKDAYS[day]}</span>
                  {hours.map((cell, hour) => (
                    <div key={hour} className="h-6 rounded-sm border border-transparent hover:border-foreground" onMouseEnter={() => setOver({ day, hour })} onClick={() => setOver({ day, hour })}>
                      <div className={cell === null ? 'h-full rounded-sm border border-dashed border-border' : 'h-full rounded-sm'} style={cell === null ? undefined : { backgroundColor: colourOf('s1'), opacity: strength(cell) }} />
                    </div>
                  ))}
                </div>
              ))}
              <span />
              {Array.from({ length: 24 }, (_, hour) => (
                <span key={hour} className="overflow-visible whitespace-nowrap text-[10px] text-muted-foreground">
                  {hour % 3 === 0 ? hourName(hour) : ''}
                </span>
              ))}
            </div>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{reading}</p>
        </>
      )}
      <SrTable caption={title} headers={['Hour', ...WEEKDAYS]} rows={Array.from({ length: 24 }, (_, hour) => [hoursName(hour), ...profile.cells.map((day) => (day[hour] === null ? NO_DATA : count(day[hour])))])} />
    </ChartCard>
  );
}
