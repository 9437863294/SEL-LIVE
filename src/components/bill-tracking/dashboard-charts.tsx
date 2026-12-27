'use client';

/**
 * Bill Tracking charts. Every mark is a link: clicking a bar opens the register or outstanding list
 * filtered to what the bar counts — no decorative charts. A mark without an address (a page the person
 * may not open) is just a mark.
 *
 * Colours come from the app's validated finance palette (the Bank Balance / Daily Requisition
 * series and ageing ramp), switched for dark mode, with a sixth ageing step for the 365+ bucket.
 * Single-measure charts use one hue; ageing uses the sequential ramp so older reads darker.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { useTheme } from '@/components/theme/ThemeProvider';
import { chartChrome } from '@/components/ui/chart';
import { monthKeyOf, monthLabel } from '@/lib/bill-tracking/calculations';
import { formatINR, formatINRCompact } from '@/lib/bill-tracking/money';

import { weekLabel } from './bt-pickers';
import { CHART_HEIGHT } from './chart-panel';

const PALETTE = {
  light: {
    billing: '#2a78d6',
    collection: '#1baf7a',
    outstanding: '#eb6834',
    single: '#2a78d6',
    ageing: ['#a9cbf4', '#86b6ef', '#5598e7', '#2a78d6', '#1c5cab', '#104281'],
  },
  dark: {
    billing: '#3987e5',
    collection: '#199e70',
    outstanding: '#d95926',
    single: '#3987e5',
    ageing: ['#184f95', '#256abf', '#3987e5', '#6da7ec', '#9ec5f4', '#c9ddf8'],
  },
} as const;

export function useBtPalette() {
  const { resolvedMode } = useTheme();
  return PALETTE[resolvedMode === 'dark' ? 'dark' : 'light'];
}

/** "₹2.66 Cr" with a space that does not break: a label is given its bar's width, and would wrap under a short bar. */
const barMoney = (value: number) => formatINRCompact(Number(value)).replace(' ', '\u00a0');
const axisMoney = (value: number) => barMoney(value).replace('₹', '');
const tooltipMoney = (value: unknown) => formatINR(Number(value));

export { ChartPanel } from './chart-panel';

/** Opens a mark's address, if it has one. */
function useOpen() {
  const router = useRouter();
  return (href: string | undefined) => {
    if (href) router.push(href);
  };
}

/** What stands in a chart's place when it has nothing to draw, as tall as the chart beside it. */
function NoChart({ children }: { children: React.ReactNode }) {
  return <p className={`${CHART_HEIGHT} flex items-center justify-center text-center text-sm text-muted-foreground`}>{children}</p>;
}

export interface FlowPoint {
  month: string;
  billing: number;
  collection: number;
  outstanding: number;
}

/**
 * Billing and collection per month as bars, outstanding at month end as a line (same ₹ axis). The line
 * ends at the month `asOf` falls in: what will be owed later is not known, and is not nil.
 */
export function BillingCollectionChart({ data, asOf, billingHref, collectionHref }: { data: FlowPoint[]; asOf: string; billingHref: (month: string) => string | undefined; collectionHref: (month: string) => string | undefined }) {
  const palette = useBtPalette();
  const open = useOpen();
  const current = monthKeyOf(asOf);
  const rows = data.map((point) => ({ ...point, outstanding: point.month > current ? null : point.outstanding, label: monthLabel(point.month).replace(/ \d{4}$/, '') }));
  return (
    <div className={CHART_HEIGHT} role="img" aria-label="Monthly billing, collection and outstanding">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={tooltipMoney} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="billing" name="Billed (net)" fill={palette.billing} radius={[4, 4, 0, 0]} maxBarSize={22} cursor="pointer" onClick={(entry: { payload?: FlowPoint }) => entry.payload && open(billingHref(entry.payload.month))} />
          <Bar dataKey="collection" name="Collected" fill={palette.collection} radius={[4, 4, 0, 0]} maxBarSize={22} cursor="pointer" onClick={(entry: { payload?: FlowPoint }) => entry.payload && open(collectionHref(entry.payload.month))} />
          <Line type="linear" dataKey="outstanding" name="Outstanding (month end)" stroke={palette.outstanding} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  href?: string;
}

/** Letters to a line beside a bar. */
const NAME_LINE = 24;

/** A name over two lines at most, broken between words; what does not fit is cut on the second. */
function nameLines(name: string): string[] {
  if (name.length <= NAME_LINE) return [name];
  const space = name.lastIndexOf(' ', NAME_LINE);
  const first = space > 0 ? name.slice(0, space) : name.slice(0, NAME_LINE);
  const rest = name.slice(first.length).trim();
  return [first, rest.length > NAME_LINE ? `${rest.slice(0, NAME_LINE - 1).trimEnd()}…` : rest];
}

/** The name beside a bar, in full on hover. Recharts gives the place and the value. */
function NameTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const name = payload?.value ?? '';
  const lines = nameLines(name);
  return (
    <text x={x} y={y} textAnchor="end" fontSize={11} fill={chartChrome.axis}>
      <title>{name}</title>
      {lines.map((line, index) => (
        <tspan key={index} x={x} dy={index ? '1.15em' : lines.length > 1 ? '-0.2em' : '0.35em'}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** Horizontal ranked bars of one measure — projects, clients, main categories. */
export function RankedBars({ data, valueLabel, empty = 'Nothing to show for the filters set.' }: { data: BarDatum[]; valueLabel: string; empty?: string }) {
  const palette = useBtPalette();
  const open = useOpen();
  const rows = data.filter((row) => row.value !== 0);
  if (!rows.length) return <NoChart>{empty}</NoChart>;
  return (
    <div className={CHART_HEIGHT} role="img" aria-label={valueLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 68, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
          <XAxis type="number" stroke={chartChrome.axis} fontSize={11} tickLine={false} tickFormatter={axisMoney} />
          <YAxis type="category" dataKey="label" stroke={chartChrome.axis} tickLine={false} width={152} interval={0} tick={<NameTick />} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(value) => [formatINR(Number(value)), valueLabel]} />
          <Bar dataKey="value" fill={palette.single} radius={[0, 4, 4, 0]} maxBarSize={20} cursor="pointer" onClick={(entry: { payload?: BarDatum }) => open(entry.payload?.href)}>
            <LabelList dataKey="value" position="right" formatter={barMoney} style={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface AgeingDatum {
  label: string;
  amount: number;
  count: number;
}

/** Outstanding by ageing bucket, darker = older. `hrefOf` gives the bills of a bucket. */
export function AgeingChart({ data, hrefOf }: { data: AgeingDatum[]; hrefOf: (bucket: string) => string | undefined }) {
  const palette = useBtPalette();
  const open = useOpen();
  if (!data.some((row) => row.amount)) return <NoChart>Nothing outstanding for the filters set.</NoChart>;
  return (
    <div className={CHART_HEIGHT} role="img" aria-label="Outstanding by ageing bucket">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} interval={0} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip cursor={chartChrome.cursor} {...chartChrome.tooltip} formatter={(value, _name, item) => [`${formatINR(Number(value))} · ${(item.payload as AgeingDatum).count} bills`, 'Outstanding']} labelFormatter={(label) => `${label} days`} />
          <Bar dataKey="amount" radius={[4, 4, 0, 0]} maxBarSize={48} cursor="pointer" onClick={(entry: { payload?: AgeingDatum }) => entry.payload && open(hrefOf(entry.payload.label))}>
            {data.map((row, index) => (
              <Cell key={row.label} fill={palette.ageing[Math.min(index, palette.ageing.length - 1)]} stroke={chartChrome.surface} strokeWidth={2} />
            ))}
            <LabelList dataKey="amount" position="top" formatter={(value: number) => (value ? barMoney(value) : '')} style={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface TargetDatum {
  week: string;
  target: number;
  actual: number;
  achievement: number | null;
}

export function TargetActualChart({ data, href }: { data: TargetDatum[]; href?: string }) {
  const palette = useBtPalette();
  const open = useOpen();
  const rows = data.map((row) => ({ ...row, label: row.week.replace(/^\d{4}-/, '') }));
  if (!rows.some((row) => row.target || row.actual)) return <NoChart>No targets or collections in these weeks. Weekly targets are set on the Targets page.</NoChart>;
  const cursor = href ? 'pointer' : undefined;
  return (
    <div className={CHART_HEIGHT} role="img" aria-label="Weekly collection target versus actual">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={chartChrome.grid} vertical={false} />
          <XAxis dataKey="label" stroke={chartChrome.axis} fontSize={11} tickLine={false} />
          <YAxis stroke={chartChrome.axis} fontSize={11} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
          <Tooltip
            cursor={chartChrome.cursor}
            {...chartChrome.tooltip}
            formatter={tooltipMoney}
            labelFormatter={(label, payload) => {
              const row = payload?.[0]?.payload as TargetDatum | undefined;
              return `${row ? weekLabel(row.week) : label}${row?.achievement !== null && row?.achievement !== undefined ? ` · ${row.achievement}% of target` : ''}`;
            }}
          />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="target" name="Target" fill={palette.billing} radius={[4, 4, 0, 0]} maxBarSize={18} cursor={cursor} onClick={() => open(href)} />
          <Bar dataKey="actual" name="Actual" fill={palette.collection} radius={[4, 4, 0, 0]} maxBarSize={18} cursor={cursor} onClick={() => open(href)} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Held vs released retention as one proportional bar with direct labels. */
export function RetentionBar({ released, balance, href }: { released: number; balance: number; href?: string }) {
  const palette = useBtPalette();
  const total = released + balance;
  const releasedPct = total > 0 ? Math.max(0, Math.min(100, (released / total) * 100)) : 0;
  const bar = (
    <>
      <span className="flex h-4 w-full gap-[2px] overflow-hidden rounded">
        <span style={{ width: `${releasedPct}%`, background: palette.collection }} className="h-full rounded-l" />
        <span style={{ width: `${100 - releasedPct}%`, background: palette.outstanding }} className="h-full rounded-r" />
      </span>
      <span className="mt-2 flex flex-wrap justify-between gap-x-3 text-xs text-slate-700">
        <span>
          <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: palette.collection }} />
          Released {formatINRCompact(released)} ({releasedPct.toFixed(0)}%)
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: palette.outstanding }} />
          Held {formatINRCompact(balance)}
        </span>
      </span>
    </>
  );
  return href ? (
    <Link href={href} className="block w-full" aria-label="Open the retention page">
      {bar}
    </Link>
  ) : (
    <div>{bar}</div>
  );
}
