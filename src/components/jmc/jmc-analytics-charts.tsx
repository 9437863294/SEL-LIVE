"use client";

/**
 * The JMC dashboard's analytics charts: the certification pipeline, measured against certified by
 * scope, open certificates by age, and the average days each stage takes.
 *
 * They replace the dashboard's run of stage cards and its list of recent certificates (the user,
 * 2026-12-03: "jmc dashboard should show dashboard not just links and cards"). Each is a card of its
 * own over one reading from `analyseJmcRegister` (project-management-jmc-dashboard.ts), so the
 * figures agree with the JMC log: the same line values, the same rule for where a certificate sits.
 *
 * The look is module-dashboard-charts.tsx's — the same card, title and validated blue / teal pair,
 * re-stepped for the dark surface — and every chart keeps to one value axis. The `--chart-N` tokens
 * are deliberately not used: they are defined for the dark theme only and come out invisible on the
 * light default. Horizontal charts grow with their bar count so labels never overlap; long names are
 * shortened on the axis and given in full in the tooltip.
 */

import type { ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import { chartChrome } from "@/components/ui/chart";
import { InfoTip } from "@/components/shared/info-tip";
import { useTheme } from "@/components/theme/ThemeProvider";
import {
  formatJmcAmount,
  type JmcAgeingBucket,
  type JmcAnalytics,
  type JmcPipelineBar,
  type JmcScopeBar,
  type JmcStageTime,
} from "@/lib/project-management-jmc-dashboard";

/** module-dashboard-charts.tsx's pair: blue for the main series, teal for what is done. */
const SERIES = {
  light: { blue: "#2662d9", teal: "#2eb88a" },
  dark: { blue: "#3b76e3", teal: "#1fa87c" },
} as const;

const AXIS_TICK = { fontSize: 11, fill: chartChrome.axis };

/** The vertical chart's fixed height — the same as the trend charts beside it. */
const VERTICAL_HEIGHT = 200;
/** Room for the value axis under a horizontal chart. */
const AXIS_ROOM = 32;
/** Category axis width; names longer than CATEGORY_CHARS are shortened on it. */
const CATEGORY_WIDTH = 112;
const CATEGORY_CHARS = 17;

/** A horizontal chart's height: a row per bar, never shorter than `min`. */
const heightFor = (rows: number, rowPx: number, min: number) =>
  Math.max(min, rows * rowPx + AXIS_ROOM);

const truncate = (text: string, max = CATEGORY_CHARS) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "0–7 days" → "0–7", "Over 90 days" → "90+": the axis says "days" once, under the chart. */
const shortAge = (label: string) =>
  label.replace(/^Over (\d+) days?$/i, "$1+").replace(/ days?$/i, "");

const formatDays = (days: number | null) =>
  days === null ? "—" : `${days.toLocaleString("en-IN", { maximumFractionDigits: 1 })} d`;

function useSeries() {
  const { resolvedMode } = useTheme();
  return SERIES[resolvedMode === "dark" ? "dark" : "light"];
}

/* ── Frame ──────────────────────────────────────────────────────────────────────────────────── */

function ChartCard({
  title,
  info,
  children,
}: {
  title: string;
  /** One line of explanation, behind an (i) beside the title. */
  info?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 border-border/60">
      <CardContent className="p-4">
        <div className="mb-2 flex min-w-0 items-center gap-1.5">
          <p className="min-w-0 truncate text-sm font-extrabold" title={title}>
            {title}
          </p>
          {info ? <InfoTip label={`About ${title}`}>{info}</InfoTip> : null}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function EmptyChart({ note, height }: { note: string; height: number }) {
  return (
    <div
      className="grid place-items-center px-4 text-center text-sm font-semibold text-muted-foreground"
      style={{ height }}
    >
      {note}
    </div>
  );
}

interface TooltipRow {
  label: string;
  value: string;
  /** A swatch for a series row; text stays in the text colours. */
  color?: string;
}

function TooltipBox({ title, rows, note }: { title: string; rows: TooltipRow[]; note?: string }) {
  return (
    <div className="max-w-[16rem] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <p className="mb-1 font-semibold leading-snug">{title}</p>
      <div className="space-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {row.color ? (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-sm"
                  style={{ backgroundColor: row.color }}
                />
              ) : null}
              {row.label}
            </span>
            <span className="font-semibold tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>
      {note ? <p className="mt-1 text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** The row under the pointer, from recharts' tooltip payload. */
const hovered = <T,>(active: boolean | undefined, payload: unknown): T | undefined =>
  active && Array.isArray(payload) ? ((payload[0] as { payload?: T } | undefined)?.payload ?? undefined) : undefined;

/* ── 1 · Certification pipeline ─────────────────────────────────────────────────────────────── */

export function JmcPipelineChart({ pipeline }: { pipeline: readonly JmcPipelineBar[] }) {
  const series = useSeries();
  const data = pipeline.map((bar) => ({ ...bar, countLabel: plural(bar.count, "JMC") }));
  const height = heightFor(data.length, 40, 160);
  const nothingRaised = data.every((bar) => bar.count === 0);

  return (
    <ChartCard
      title="Certification pipeline"
      info="What is waiting at each stage of the JMC workflow, by value, and what has cleared every stage. Rejected certificates are left out."
    >
      {data.length === 0 ? (
        <EmptyChart note="No workflow stages configured" height={160} />
      ) : nothingRaised ? (
        <EmptyChart note="Nothing raised yet" height={160} />
      ) : (
        <div className="w-full" style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 4, right: 64, bottom: 0, left: 4 }}
              barCategoryGap="28%"
              accessibilityLayer
            >
              <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
              <XAxis
                type="number"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                tickFormatter={(value: number) => formatJmcAmount(Number(value))}
                minTickGap={12}
              />
              <YAxis
                type="category"
                dataKey="label"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                width={CATEGORY_WIDTH}
                interval={0}
                tickFormatter={(value: string) => truncate(String(value))}
              />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const bar = hovered<(typeof data)[number]>(active, payload);
                  if (!bar) return null;
                  return (
                    <TooltipBox
                      title={bar.label}
                      rows={[
                        {
                          label: bar.kind === "done" ? "Through every stage" : "Waiting here",
                          value: plural(bar.count, "JMC"),
                          color: bar.kind === "done" ? series.teal : series.blue,
                        },
                        { label: "Value", value: formatJmcAmount(bar.value) },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="value" name="Value" radius={[0, 4, 4, 0]}>
                {data.map((bar) => (
                  <Cell key={bar.key} fill={bar.kind === "done" ? series.teal : series.blue} />
                ))}
                <LabelList dataKey="countLabel" position="right" fontSize={11} fill={chartChrome.axis} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

/* ── 2 · Measured vs certified by scope ─────────────────────────────────────────────────────── */

export function JmcScopeChart({
  byScope,
  scopeField,
}: {
  byScope: readonly JmcScopeBar[];
  scopeField: JmcAnalytics["scopeField"];
}) {
  const series = useSeries();
  const title = `Measured vs certified by ${scopeField}`;
  const data = byScope.map((scope) => ({ ...scope }));
  const height = heightFor(data.length, 52, 180);
  const nothingMeasured = data.every((scope) => scope.measured === 0 && scope.certified === 0);

  return (
    <ChartCard
      title={title}
      info={`The value measured on JMC lines in each ${scopeField}, against what has been certified. Rejected certificates are left out.`}
    >
      {data.length === 0 || nothingMeasured ? (
        <EmptyChart note="Nothing measured yet" height={180} />
      ) : (
        <div className="w-full" style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 4, right: 16, bottom: 0, left: 4 }}
              barCategoryGap="24%"
              barGap={2}
              accessibilityLayer
            >
              <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
              <XAxis
                type="number"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                tickFormatter={(value: number) => formatJmcAmount(Number(value))}
                minTickGap={12}
              />
              <YAxis
                type="category"
                dataKey="label"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                width={CATEGORY_WIDTH}
                interval={0}
                tickFormatter={(value: string) => truncate(String(value))}
              />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const scope = hovered<(typeof data)[number]>(active, payload);
                  if (!scope) return null;
                  const share =
                    scope.measured > 0
                      ? `${((scope.certified / scope.measured) * 100).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`
                      : "—";
                  return (
                    <TooltipBox
                      title={scope.label}
                      rows={[
                        { label: "Measured", value: formatJmcAmount(scope.measured), color: series.blue },
                        { label: "Certified", value: formatJmcAmount(scope.certified), color: series.teal },
                        { label: "Certified share", value: share },
                      ]}
                      note={`On ${plural(scope.count, "certificate")}`}
                    />
                  );
                }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={24}
                iconType="square"
                iconSize={8}
                wrapperStyle={{ fontSize: 12 }}
                formatter={(value: string) => <span className="text-foreground">{value}</span>}
              />
              <Bar dataKey="measured" name="Measured" fill={series.blue} radius={[0, 4, 4, 0]} />
              <Bar dataKey="certified" name="Certified" fill={series.teal} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

/* ── 3 · Open certificates by age ───────────────────────────────────────────────────────────── */

export function JmcAgeingChart({ ageing }: { ageing: readonly JmcAgeingBucket[] }) {
  const series = useSeries();
  const data = ageing.map((bucket) => ({ ...bucket, short: shortAge(bucket.label) }));
  const nothingWaiting = data.every((bucket) => bucket.count === 0);

  return (
    <ChartCard
      title="Open certificates by age"
      info="Certificates still in the workflow, by how many days ago they were raised. Rejected certificates are left out."
    >
      {data.length === 0 || nothingWaiting ? (
        <EmptyChart note="Nothing waiting" height={VERTICAL_HEIGHT} />
      ) : (
        <>
          <div className="w-full" style={{ height: VERTICAL_HEIGHT }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                margin={{ top: 4, right: 8, bottom: 0, left: -12 }}
                accessibilityLayer
              >
                <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                <XAxis
                  dataKey="short"
                  tick={AXIS_TICK}
                  stroke={chartChrome.axis}
                  interval={0}
                />
                <YAxis allowDecimals={false} tick={AXIS_TICK} stroke={chartChrome.axis} />
                <Tooltip
                  cursor={chartChrome.cursor}
                  content={({ active, payload }) => {
                    const bucket = hovered<(typeof data)[number]>(active, payload);
                    if (!bucket) return null;
                    return (
                      <TooltipBox
                        title={bucket.label}
                        rows={[
                          { label: "Waiting", value: plural(bucket.count, "JMC"), color: series.blue },
                          { label: "Value", value: formatJmcAmount(bucket.value) },
                        ]}
                      />
                    );
                  }}
                />
                <Bar dataKey="count" name="Waiting" fill={series.blue} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-center text-[11px] text-muted-foreground">Days since raised</p>
        </>
      )}
    </ChartCard>
  );
}

/* ── 4 · Average days at each stage ─────────────────────────────────────────────────────────── */

export function JmcStageTimeChart({ stageTimes }: { stageTimes: readonly JmcStageTime[] }) {
  const series = useSeries();
  const data = stageTimes.map((stage) => ({
    ...stage,
    // A step nobody has cleared draws no bar (zero length, so recharts never meets a null width);
    // its label and its tooltip say "—" rather than "0 d".
    days: stage.averageDays ?? 0,
    daysLabel: formatDays(stage.averageDays),
  }));
  const height = heightFor(data.length, 40, 160);
  const anySample = data.some((stage) => stage.averageDays !== null);

  return (
    <ChartCard
      title="Average days at each stage"
      info="For the certificates that have cleared a stage: the mean number of days from reaching it to clearing it. A slow stage is where certificates queue."
    >
      {data.length === 0 || !anySample ? (
        <EmptyChart note="No certificate has cleared a stage yet" height={160} />
      ) : (
        <div className="w-full" style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 4, right: 56, bottom: 0, left: 4 }}
              barCategoryGap="28%"
              accessibilityLayer
            >
              <CartesianGrid stroke={chartChrome.grid} horizontal={false} />
              <XAxis
                type="number"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                tickFormatter={(value: number) => `${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 1 })} d`}
                minTickGap={12}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={AXIS_TICK}
                stroke={chartChrome.axis}
                width={CATEGORY_WIDTH}
                interval={0}
                tickFormatter={(value: string) => truncate(String(value))}
              />
              <Tooltip
                cursor={chartChrome.cursor}
                content={({ active, payload }) => {
                  const stage = hovered<(typeof data)[number]>(active, payload);
                  if (!stage) return null;
                  return (
                    <TooltipBox
                      title={stage.name}
                      rows={[{ label: "Average", value: formatDays(stage.averageDays), color: series.blue }]}
                      note={`Cleared by ${plural(stage.cleared, "JMC")} · ${stage.waiting} waiting`}
                    />
                  );
                }}
              />
              <Bar dataKey="days" name="Average days" fill={series.blue} radius={[0, 4, 4, 0]}>
                <LabelList dataKey="daysLabel" position="right" fontSize={11} fill={chartChrome.axis} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}
