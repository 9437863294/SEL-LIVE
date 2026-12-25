'use client';

/**
 * What every Recurring Payments screen is built from, over the app's shared parts (PageHeader,
 * TableCard, FilterBar): the slim figure strip, a titled panel, ranked bars in place of donuts, the
 * "More filters" pop-up, chart colours, and the classes that keep a register's key columns in view.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { SectionHeader } from '@/components/shared/page-header';
import { InfoTip } from '@/components/shared/info-tip';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { chartChrome } from '@/components/ui/chart';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { currency } from '@/lib/recurring-payments';
import { inrShort } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';

/** "Worth checking" as one line per finding: the app's list for it, under this module's name. */
export { DprFindingsList as RpFindings, type DprFinding as RpFinding } from '@/components/project-management/dpr/reports-parts';

/* ── figures ────────────────────────────────────────────────────────────────────────────────── */

export interface RpFigure {
  label: string;
  value: ReactNode;
  /** A short line under the figure: how many payments it covers. */
  note?: string;
  /** The dot's colour. Decorative; the label says what the figure is. */
  accent: string;
  /** What the figure counts, behind an (i). */
  info?: string;
  /** Opens the rows behind the figure. */
  href?: string;
  /** Marks a figure that needs attention — with an icon, never by colour alone. */
  alert?: boolean;
}

/** Tailwind has to see each class written out. */
const FIGURE_COLUMNS: Record<number, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
  5: 'sm:grid-cols-3 xl:grid-cols-5',
  6: 'sm:grid-cols-3 xl:grid-cols-6',
  7: 'sm:grid-cols-4 2xl:grid-cols-7',
  8: 'sm:grid-cols-4',
  10: 'sm:grid-cols-5',
};

/** Figures in one slim card: two to a row on a phone, up to six across on a wide screen. */
export function RpStatStrip({ label, figures, className }: { label: string; figures: readonly RpFigure[]; className?: string }) {
  const odd = figures.length % 2 === 1;
  return (
    <section
      aria-label={label}
      className={cn('grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border shadow-sm', FIGURE_COLUMNS[figures.length] ?? 'sm:grid-cols-4', className)}
    >
      {figures.map((figure, index) => (
        <div
          key={figure.label}
          className={cn(
            'relative min-w-0 bg-[hsl(var(--card))] px-3 py-2 sm:px-3.5',
            // Two to a row on a phone; with an odd number the first takes a row of its own.
            odd && index === 0 && 'col-span-2 sm:col-span-1',
            figure.href && 'transition-colors focus-within:bg-muted hover:bg-muted',
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: figure.accent }} aria-hidden="true" />
            {figure.href ? (
              // The link covers the whole cell; the (i) sits above it, never inside it.
              <Link href={figure.href} className="min-w-0 truncate outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring" title={figure.label}>
                {figure.label}
              </Link>
            ) : (
              <span className="truncate" title={figure.label}>{figure.label}</span>
            )}
            {figure.info && (
              <span className="relative z-[1] inline-flex">
                <InfoTip label={`About ${figure.label.toLowerCase()}`}>{figure.info}</InfoTip>
              </span>
            )}
          </div>
          <div className={cn('mt-0.5 flex min-w-0 items-center gap-1.5 text-lg font-extrabold leading-tight tabular-nums', figure.alert && 'text-rose-700')}>
            {figure.alert && <AlertTriangle className="h-4 w-4 shrink-0" aria-label="Needs attention" />}
            <span className="min-w-0 break-words">{figure.value}</span>
          </div>
          {figure.note && <div className="truncate text-[11px] text-muted-foreground" title={figure.note}>{figure.note}</div>}
        </div>
      ))}
    </section>
  );
}

/* ── panels ─────────────────────────────────────────────────────────────────────────────────── */

/** A titled card. The explanation goes behind the (i); `aside` holds a legend or a small control. */
export function RpPanel({
  title,
  info,
  icon,
  aside,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  info?: ReactNode;
  icon?: LucideIcon;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <Card className={cn('min-w-0 p-4 sm:p-5', className)}>
      <SectionHeader title={title} icon={icon} description={info} descriptionAs="info" actions={aside} />
      <div className={bodyClassName}>{children}</div>
    </Card>
  );
}

export function RpEmpty({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('flex min-h-32 items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground', className)}>{children}</p>;
}

/* ── ranked bars ────────────────────────────────────────────────────────────────────────────── */

export interface RpBarRow {
  id?: string;
  name: string;
  value: number;
  /** After the amount: "12 payments". */
  note?: string;
  href?: string;
}

/**
 * Ranked horizontal bars, each with its name, figure and share in text — what this module uses in
 * place of a donut, whose slices carry neither. One colour for every bar: the names have no order,
 * so shading them would only repeat the length.
 *
 * `total` must cover every row when `rows` is a top-N cut; the rest is shown as "Everything else".
 */
export function RpBarList({ rows, total, format = currency, empty = 'Nothing to show yet.' }: { rows: readonly RpBarRow[]; total?: number; format?: (value: number) => string; empty?: string }) {
  const series = useRpSeries();
  const shown = rows.reduce((sum, row) => sum + row.value, 0);
  const whole = total ?? shown;
  const rest = whole - shown;
  const all = rest > 0.5 ? [...rows, { id: '__rest', name: 'Everything else', value: rest }] : rows;
  const longest = Math.max(1, ...all.map((row) => row.value));
  if (!rows.length) return <RpEmpty>{empty}</RpEmpty>;
  return (
    <ul className="space-y-2.5">
      {all.map((row) => {
        const share = whole ? (row.value / whole) * 100 : 0;
        const name = <span className="min-w-0 truncate font-medium" title={row.name}>{row.name}</span>;
        return (
          <li key={row.id ?? row.name} className="text-[13px]">
            <div className="flex items-baseline justify-between gap-3">
              {'href' in row && row.href ? <Link href={row.href} className="min-w-0 truncate font-medium hover:underline" title={row.name}>{row.name}</Link> : name}
              <span className="shrink-0 tabular-nums">
                {format(row.value)}
                {'note' in row && row.note && <span className="ml-1.5 text-xs text-muted-foreground max-sm:hidden">{row.note}</span>}
                <span className="ml-1.5 inline-block w-10 text-right text-xs text-muted-foreground">{share > 0 && share < 0.5 ? '<1%' : `${share.toFixed(0)}%`}</span>
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full min-w-[2px] rounded-full" style={{ width: `${Math.max(0, (row.value / longest) * 100)}%`, backgroundColor: row.id === '__rest' ? chartChrome.axis : series.blue }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ── filters ────────────────────────────────────────────────────────────────────────────────── */

/**
 * The filters used now and then, behind one button. A register shows its search and the two or three
 * filters used daily on the bar, and the rest in here, so the bar stays on one line.
 */
export function RpMoreFilters({ activeCount, children, label = 'More filters' }: { activeCount: number; children: ReactNode; label?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="gap-1.5">
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          {label}
          {activeCount > 0 ? ` (${activeCount})` : ''}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70vh] w-[min(92vw,30rem)] overflow-y-auto p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

/** One labelled control inside `RpMoreFilters`. Pass the control its own `id` = `htmlFor`. */
export function RpFilterField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/* ── charts ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * Series colours, as Bank Balance's charts use (`bank-balance/dashboard-charts.tsx`): validated as a
 * set in both modes. Recharts takes them as SVG attributes, which the dark stylesheet cannot reach,
 * so the step is chosen here. Aqua is under 3:1 on white — a chart carries its figures in text too.
 */
const SERIES = {
  light: { blue: '#2a78d6', orange: '#eb6834', aqua: '#1baf7a', muted: '#94a3b8' },
  dark: { blue: '#3987e5', orange: '#d95926', aqua: '#199e70', muted: '#64748b' },
} as const;

export function useRpSeries() {
  const { resolvedMode } = useTheme();
  return SERIES[resolvedMode === 'dark' ? 'dark' : 'light'];
}

export function RpLegend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function RpTooltipBox({ title, rows }: { title: ReactNode; rows: Array<{ label: string; value: string; color?: string; strong?: boolean }> }) {
  return (
    <div style={chartChrome.tooltip.contentStyle} className="min-w-[180px] px-3 py-2 shadow-md">
      <p className="mb-1 text-xs font-semibold">{title}</p>
      <div className="space-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 opacity-80">
              {row.color && <span aria-hidden="true" className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: row.color }} />}
              {row.label}
            </span>
            <span className={cn('tabular-nums', row.strong && 'font-semibold')}>{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Axis and grid settings shared by the module's charts. Spread onto recharts' `XAxis` / `YAxis`. */
export const rpAxis = { stroke: chartChrome.axis, fontSize: 11, tickLine: false, axisLine: false } as const;
export const rpMoneyTick = (value: number) => (value === 0 ? '0' : inrShort(Number(value)).replace(/\.?0+(?=\u00a0)/, ''));

/* ── registers ──────────────────────────────────────────────────────────────────────────────── */

/**
 * Keeps a wide register's first column (what the row is) and last column (its actions) in view while
 * the rest scrolls sideways. Put them on the matching `TableHead` and `TableCell`. The colours are
 * opaque because the other columns pass underneath.
 */
/**
 * A payment's title in a table cell. Two lines rather than one: it ends in the month ("Head Office
 * electricity — Aug 2026"), which is what tells one row from the next.
 */
export const RP_TITLE = 'line-clamp-2 min-w-[10rem] max-w-[14rem] whitespace-normal font-medium leading-snug';

export const RP_PIN_START_HEAD = 'sm:!sticky sm:left-0 sm:!z-[12]';
export const RP_PIN_START = 'bg-[hsl(var(--card))] sm:sticky sm:left-0 sm:z-[5] sm:shadow-[1px_0_0_0_hsl(var(--border))]';
export const RP_PIN_END_HEAD = '!sticky right-0 !z-[12] text-right';
export const RP_PIN_END = 'sticky right-0 z-[5] whitespace-nowrap bg-[hsl(var(--card))] text-right shadow-[-1px_0_0_0_hsl(var(--border))]';
