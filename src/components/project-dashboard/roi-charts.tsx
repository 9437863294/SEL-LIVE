'use client';

/** The ROI pages' charts. In their own file so the chart library loads after the figures. */

import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_HEIGHT } from '@/components/bill-tracking/chart-panel';
import { useBtPalette } from '@/components/bill-tracking/dashboard-charts';
import { chartChrome } from '@/components/ui/chart';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';
import type { Period, RoiPeriod } from '@/lib/project-dashboard/roi';
import { periodName } from '@/lib/project-dashboard/roi-figures';
import type { CashPoint } from '@/lib/project-dashboard/roi-insights';

const LOSS = '#e11d48';
const barMoney = (value: number) => formatINRCompact(Number(value)).replace(' ', '\u00a0');
const axisMoney = (value: number) => barMoney(value).replace('₹', '');
const axisPercent = (value: number) => `${Number(value).toLocaleString('en-IN')}%`;
/** The axis has the short name; the whole one is in the tooltip. */
const named = <Row extends Pick<RoiPeriod, 'from' | 'to'>>(rows: readonly Row[], by: Period) => rows.map((row) => ({ ...row, label: periodName(row, by, false), whole: periodName(row, by) }));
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

/** All that has come in against all that has gone out. Where the green line is above, the project has paid for itself. */
export function CashCurve({ rows, by }: { rows: readonly CashPoint[]; by: Period }) {
  const palette = useBtPalette();
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={`Received and spent to date, by ${by}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={named(rows, by)} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip {...chartChrome.tooltip} labelFormatter={wholeName} formatter={(value) => formatINR(Number(value))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Line type="linear" dataKey="out" name="Spent and interest" stroke={palette.outstanding} strokeWidth={2} dot={false} activeDot={{ r: 5 }} />
          <Line type="linear" dataKey="received" name="Received" stroke={palette.collection} strokeWidth={2} dot={false} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RoiLine({ rows, by, target }: { rows: readonly RoiPeriod[]; by: Period; target: number | null }) {
  const palette = useBtPalette();
  /** Nought and the target are always in sight, however far off the return is; the axis ends on round numbers. */
  const seen = [0, target ?? 0, ...rows.flatMap((row) => row.roiPct ?? [])];
  const [low, high] = [Math.min(...seen), Math.max(...seen)];
  const size = 10 ** Math.floor(Math.log10(Math.max(high - low, 20) / 6));
  const step = size * ([1, 2.5, 5, 10].find((times) => (high - low) / (size * times) <= 6) ?? 10);
  const ends = [Math.floor(low / step) * step, Math.max(step, Math.ceil(high / step) * step)];
  const ticks = Array.from({ length: Math.round((ends[1]! - ends[0]!) / step) + 1 }, (_, index) => ends[0]! + index * step);
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={`ROI so far, by ${by}${target === null ? '' : `, against a target of ${target}%`}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={named(rows, by)} margin={{ top: 14, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} minTickGap={12} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisPercent} width={56} domain={ends} ticks={ticks} />
          <ReferenceLine y={0} stroke={chartChrome.axis} />
          {target !== null ? <ReferenceLine y={target} stroke={palette.billing} strokeDasharray="5 4" label={{ value: `Target ${target}%`, position: 'insideBottomLeft', fontSize: 11, fill: 'currentColor' }} /> : null}
          <Tooltip {...chartChrome.tooltip} labelFormatter={wholeName} formatter={(value) => `${Number(value).toFixed(1)}%`} />
          <Line type="linear" dataKey="roiPct" name="ROI so far" stroke={palette.collection} strokeWidth={2} dot={rows.length > 40 ? false : { r: 3 }} activeDot={{ r: 5 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** How what was received becomes what is left: each bar begins where the one before it ends. */
export function ReturnBridge({ received, spent, interest, left }: { received: number; spent: number; interest: number; left: number }) {
  const palette = useBtPalette();
  const steps = [
    { name: 'Received', range: [0, received], amount: received, colour: palette.collection },
    { name: 'Spent', range: [received - spent, received], amount: -spent, colour: palette.outstanding },
    ...(interest > 0 ? [{ name: 'Interest', range: [left, received - spent], amount: -interest, colour: LOSS }] : []),
    { name: 'Left', range: left < 0 ? [left, 0] : [0, left], amount: left, colour: left < 0 ? LOSS : palette.billing },
  ].map((step) => ({ ...step, said: barMoney(step.amount) }));
  return (
    <div className="h-56" role="img" aria-label={`Received ${formatINR(received)}, less ${formatINR(spent)} spent${interest > 0 ? ` and ${formatINR(interest)} interest` : ''}, leaves ${formatINR(left)}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={steps} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="name" stroke={chartChrome.axis} fontSize={12} tickLine={false} axisLine={false} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <ReferenceLine y={0} stroke={chartChrome.axis} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(_value, _name, item: { payload?: { amount?: number } }) => [formatINR(Number(item.payload?.amount ?? 0)), 'Amount']} />
          <Bar dataKey="range" radius={4} maxBarSize={72} isAnimationActive={false}>
            {steps.map((step) => <Cell key={step.name} fill={step.colour} />)}
            <LabelList dataKey="said" position="top" fontSize={12} fontWeight={600} fill="currentColor" />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** A bar's figure, always to the right of it: on the left, a loss would stand over the project's name. */
function BarFigure({ x = 0, y = 0, width = 0, height = 0, value, say }: { x?: number | string; y?: number | string; width?: number | string; height?: number | string; value?: unknown; say: (value: number) => string }) {
  const [left, wide] = [Number(x), Number(width)];
  return <text x={Math.max(left, left + wide) + 6} y={Number(y) + Number(height) / 2} dy="0.35em" fontSize={11} fill="currentColor">{say(Number(value))}</text>;
}

/** One figure of each project, on one scale through nought. */
export function ProjectBars({ rows, kind, name }: { rows: readonly { id: string; name: string; value: number }[]; kind: 'percent' | 'money'; name: string }) {
  const palette = useBtPalette();
  const isNarrow = useIsMobile();
  const say = (value: number) => (kind === 'percent' ? `${Number(value).toFixed(1)}%` : barMoney(value));
  return (
    <div style={{ height: Math.max(120, rows.length * 34 + 30) }} role="img" aria-label={`${name}, by project`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows.map((row) => ({ ...row, short: row.name.length > 25 ? `${row.name.slice(0, 24).trimEnd()}…` : row.name }))} layout="vertical" margin={{ top: 0, right: 64, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
          <XAxis type="number" stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={kind === 'percent' ? axisPercent : axisMoney} />
          <YAxis type="category" dataKey="short" stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} width={isNarrow ? 118 : 188} interval={0} />
          <ReferenceLine x={0} stroke={chartChrome.axis} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} labelFormatter={(_, points) => (points?.[0]?.payload as { name?: string } | undefined)?.name ?? ''} formatter={(value) => [kind === 'percent' ? say(Number(value)) : formatINR(Number(value)), name]} />
          <Bar dataKey="value" name={name} radius={4} maxBarSize={18}>
            {rows.map((row) => <Cell key={row.id} fill={row.value < 0 ? LOSS : kind === 'percent' ? palette.collection : palette.billing} />)}
            <LabelList dataKey="value" content={<BarFigure say={say} />} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
