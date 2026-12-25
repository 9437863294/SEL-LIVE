'use client';

/**
 * Charts of Application Update Status, on recharts like the rest of the app's dashboards.
 *
 * Colour follows the data-viz reference palette: the stacked activity series take its first four
 * categorical slots in fixed order (added, updated, deleted, other), each with a selected dark-mode
 * step; single-series bars take slot 1 and need no legend. Text stays in the text colours, a 2px
 * surface gap separates stacked segments, bars end in 4px rounded caps, and every bar has a
 * tooltip. Each chart carries a screen-reader table of the same numbers.
 */

import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { Card, CardContent } from '@/components/ui/card';
import { chartChrome } from '@/components/ui/chart';
import { InfoTip } from '@/components/shared/info-tip';
import { useTheme } from '@/components/theme/ThemeProvider';
import { ACTION_TYPE_META, headlineCounts } from '@/lib/audit/audit-actions';
import { pageLabel } from '@/lib/audit/audit-route';
import { formatDayKey } from '@/lib/audit/audit-time';
import type { ActionType, DayStat, ModuleStat, PageStat, TypeCounts, UserStat } from '@/lib/audit/audit-types';

const PALETTE = {
  light: { s1: '#257de0', s2: '#f47230', s3: '#00b894', s4: '#f2a600' },
  dark: { s1: '#338ced', s2: '#e76624', s3: '#00a888', s4: '#d28e05' },
} as const;

export function useSeries() {
  const { resolvedMode } = useTheme();
  return PALETTE[resolvedMode === 'dark' ? 'dark' : 'light'];
}

export const AXIS_TICK = { fontSize: 11, fill: chartChrome.axis };
const CATEGORY_WIDTH = 132;
const CATEGORY_CHARS = 20;
const n = (value: number) => value.toLocaleString('en-IN');
const truncate = (text: string, max = CATEGORY_CHARS) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/* ── frame ───────────────────────────────────────────────────────────────────────────────────── */

export function ChartCard({ title, info, legend, children }: { title: string; info?: ReactNode; legend?: ReactNode; children: ReactNode }) {
  return (
    <Card className="min-w-0 border-border/60">
      <CardContent className="p-4">
        <div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="min-w-0 truncate text-sm font-extrabold" title={title}>
              {title}
            </p>
            {info ? <InfoTip label={`About ${title}`}>{info}</InfoTip> : null}
          </div>
          {legend ? <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">{legend}</div> : null}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

export function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

export function EmptyChart({ note, height }: { note: string; height: number }) {
  return (
    <div className="grid place-items-center px-4 text-center text-sm font-semibold text-muted-foreground" style={{ height }}>
      {note}
    </div>
  );
}

export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
}

export function TooltipBox({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="max-w-[18rem] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <p className="mb-1 font-semibold leading-snug">{title}</p>
      <div className="space-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {row.color ? <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: row.color }} /> : null}
              {row.label}
            </span>
            <span className="font-semibold tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export const hovered = <T,>(active: boolean | undefined, payload: unknown): T | undefined =>
  active && Array.isArray(payload) ? ((payload[0] as { payload?: T } | undefined)?.payload ?? undefined) : undefined;

export function SrTable({ caption, headers, rows }: { caption: string; headers: string[]; rows: Array<Array<string | number>> }) {
  // `sr-only` goes on a wrapper, not the table: a table ignores the 1px height and grows to its
  // rows, so a financial year's 260 hidden rows stretched the page far below its content.
  return (
    <div className="sr-only">
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

/* ── activity per day: stacked ───────────────────────────────────────────────────────────────── */

const otherOf = (byType: TypeCounts, total: number) => {
  const h = headlineCounts(byType);
  return Math.max(0, total - h.added - h.updated - h.deleted);
};

export function DailyActivityChart({ days }: { days: readonly DayStat[] }) {
  const series = useSeries();
  const height = 220;
  const rows = days.map((day) => {
    const h = headlineCounts(day.counts.byType);
    return { day: day.day, label: formatDayKey(day.day), added: h.added, updated: h.updated, deleted: h.deleted, other: otherOf(day.counts.byType, day.counts.total), total: day.counts.total };
  });
  const any = rows.some((row) => row.total > 0);
  const keys = [
    { key: 'added', label: 'Added', color: series.s1 },
    { key: 'updated', label: 'Updated', color: series.s2 },
    { key: 'deleted', label: 'Deleted', color: series.s3 },
    { key: 'other', label: 'Other', color: series.s4 },
  ] as const;
  return (
    <ChartCard
      title="Activity per day"
      info="Each day's recorded actions, split into records added, updated and deleted. Other is exports, logins and anything not about a record. Days are India Standard Time."
      legend={any ? keys.map((k) => <LegendItem key={k.key} color={k.color} label={k.label} />) : null}
    >
      {!any ? (
        <EmptyChart note="No activity in this period" height={height} />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: -12 }} barCategoryGap={rows.length > 40 ? 1 : 4}>
              <CartesianGrid stroke={chartChrome.grid} vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} interval="preserveStartEnd" minTickGap={16} />
              <YAxis allowDecimals={false} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} width={44} />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const row = hovered<(typeof rows)[number]>(active, payload);
                  if (!row) return null;
                  return (
                    <TooltipBox
                      title={`${row.label} · ${n(row.total)} activities`}
                      rows={keys.map((k) => ({ label: k.label, value: n(row[k.key]), color: k.color }))}
                    />
                  );
                }}
              />
              {keys.map((k, i) => (
                <Bar
                  key={k.key}
                  dataKey={k.key}
                  name={k.label}
                  stackId="a"
                  fill={k.color}
                  stroke={chartChrome.surface}
                  strokeWidth={1}
                  radius={i === keys.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <SrTable caption="Activity per day" headers={['Day', 'Added', 'Updated', 'Deleted', 'Other', 'Total']} rows={rows.map((r) => [r.label, r.added, r.updated, r.deleted, r.other, r.total])} />
    </ChartCard>
  );
}

/* ── single-series horizontal bars ───────────────────────────────────────────────────────────── */

interface BarRow {
  key: string;
  label: string;
  value: number;
  detail?: TooltipRow[];
}

function HorizontalBars({ title, info, rows, empty, valueLabel }: { title: string; info?: ReactNode; rows: BarRow[]; empty: string; valueLabel: string }) {
  const series = useSeries();
  const height = Math.max(160, rows.length * 28 + 24);
  const data = rows.map((row) => ({ ...row, short: truncate(row.label) }));
  return (
    <ChartCard title={title} info={info}>
      {!rows.length ? (
        <EmptyChart note={empty} height={160} />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 36, bottom: 0, left: 0 }} barCategoryGap={6}>
              <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} />
              <YAxis type="category" dataKey="short" width={CATEGORY_WIDTH} tick={AXIS_TICK} stroke={chartChrome.axis} tickLine={false} />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const row = hovered<(typeof data)[number]>(active, payload);
                  if (!row) return null;
                  return <TooltipBox title={row.label} rows={[{ label: valueLabel, value: n(row.value), color: series.s1 }, ...(row.detail ?? [])]} />;
                }}
              />
              <Bar dataKey="value" name={valueLabel} fill={series.s1} radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <SrTable caption={title} headers={['Name', valueLabel]} rows={rows.map((r) => [r.label, r.value])} />
    </ChartCard>
  );
}

const breakdown = (byType: TypeCounts): TooltipRow[] => {
  const h = headlineCounts(byType);
  return [
    { label: 'Added', value: n(h.added) },
    { label: 'Updated', value: n(h.updated) },
    { label: 'Deleted', value: n(h.deleted) },
  ];
};

export function ModuleActivityChart({ modules, limit = 10 }: { modules: readonly ModuleStat[]; limit?: number }) {
  const rows = modules.slice(0, limit).map((m) => ({ key: m.module, label: m.module, value: m.counts.total, detail: breakdown(m.counts.byType) }));
  return (
    <HorizontalBars
      title="Most active modules"
      info={modules.length > limit ? `The ${limit} modules with the most recorded actions in the period.` : 'Recorded actions per module in the period.'}
      rows={rows}
      empty="No module recorded any activity"
      valueLabel="Activities"
    />
  );
}

export function ActionMixChart({ byType }: { byType: TypeCounts }) {
  const rows = (Object.entries(byType) as Array<[ActionType, number]>)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([type, value]) => ({ key: type, label: ACTION_TYPE_META[type].figure, value }));
  return <HorizontalBars title="What kind of activity" info="Recorded actions by type: created, updated, approved and so on." rows={rows} empty="No activity in this period" valueLabel="Activities" />;
}

export function PeopleChart({ users, names, limit = 10 }: { users: readonly UserStat[]; names: (userId: string, fallback: string | null) => string; limit?: number }) {
  const rows = users.slice(0, limit).map((u) => ({ key: u.userId, label: names(u.userId, u.name), value: u.counts.total, detail: breakdown(u.counts.byType) }));
  return (
    <HorizontalBars
      title="Most active people"
      info={users.length > limit ? `The ${limit} people with the most recorded actions in the period.` : 'Recorded actions per person in the period.'}
      rows={rows}
      empty="Nobody recorded any activity"
      valueLabel="Activities"
    />
  );
}

export function PageActivityChart({ pages, moduleRoute, limit = 10 }: { pages: readonly PageStat[]; moduleRoute: string | null; limit?: number }) {
  const rows = pages.slice(0, limit).map((p) => ({ key: p.route || '-', label: p.route ? pageLabel(p.route, moduleRoute) : 'Page not recorded', value: p.counts.total, detail: breakdown(p.counts.byType) }));
  return (
    <HorizontalBars
      title="Most active pages"
      info="Recorded actions per page. Pages are recorded from 15 Dec 2026; earlier activity shows as Page not recorded."
      rows={rows}
      empty="No page recorded any activity"
      valueLabel="Activities"
    />
  );
}
