"use client";

/** A baseline's planned value over time — the S-curve — with another plan behind it when there is one. */

import { useMemo, useState } from "react";
import { LineChart as LineChartIcon } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  MONEY_AXIS,
  PlanChartCard,
  PlanFiguresTable,
  PlanLegend,
  PlanTooltip,
  moneyCell,
  timeAxis,
  todayLine,
  usePlanColours,
  type PlanChartView,
} from "@/components/project-management/controls/baseline-chart-kit";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { chartChrome } from "@/components/ui/chart";
import { formatINRCompact } from "@/lib/bill-tracking/money";
import { formatIsoDate } from "@/lib/iso-date";
import { plannedCurveRows, type BaselineLine, type PlannedCurveRow } from "@/lib/project-control-baseline";

export function PlannedCurveCard({
  title = "The plan over time",
  lines,
  label,
  other,
  today,
}: {
  title?: string;
  lines: readonly BaselineLine[];
  /** This plan's name in the legend. */
  label: string;
  /** The plan to hold it against. */
  other?: { label: string; lines: readonly BaselineLine[] } | null;
  today: string;
}) {
  const colours = usePlanColours();
  const [view, setView] = useState<PlanChartView>("chart");
  const otherLines = other?.lines;
  const rows = useMemo(() => plannedCurveRows(lines, otherLines), [lines, otherLines]);
  const first = rows.at(0);
  const last = rows.at(-1);

  const about = (
    <>
      The value of the work that should be done by each date, added up. It climbs to the whole budget at the
      planned finish. A line planned month by month counts each month’s figure from the first day of that month.
    </>
  );

  if (!first || !last) {
    return (
      <PlanChartCard title={title} about={about} view="chart">
        <PmEmptyState
          icon={LineChartIcon}
          title="Nothing to draw yet"
          description="Give the lines a planned start and finish, and the curve draws itself."
        />
      </PlanChartCard>
    );
  }

  return (
    <PlanChartCard title={title} about={about} view={view} onView={setView}>
      {view === "table" ? (
        <PlanFiguresTable<PlannedCurveRow>
          caption={`${title}, by month`}
          rows={rows}
          columns={[
            { header: "As of", cell: (row) => formatIsoDate(row.date) },
            { header: `${other ? label : "Planned"} (₹)`, cell: (row) => moneyCell(row.plannedValue) },
            { header: other ? "Done (%)" : "Planned (%)", cell: (row) => row.plannedPct.toFixed(2) },
            ...(other
              ? [
                  { header: `${other.label} (₹)`, cell: (row: PlannedCurveRow) => moneyCell(row.otherValue) },
                  { header: "Of its budget (%)", cell: (row: PlannedCurveRow) => row.otherPct?.toFixed(2) ?? "—" },
                ]
              : []),
          ]}
        />
      ) : (
        <>
          {other ? (
            <PlanLegend
              items={[
                { series: "planned", label },
                { series: "other", label: other.label },
              ]}
            />
          ) : null}
          <div
            className="h-64 w-full min-w-0 sm:h-72"
            role="img"
            aria-label={`${title}: ${label}, from ${formatIsoDate(first.date)} to ${formatIsoDate(last.date)}, reaching ${formatINRCompact(last.plannedValue)}. The table shows every month.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                <XAxis {...timeAxis(first.date, last.date)} />
                <YAxis {...MONEY_AXIS} />
                <Tooltip
                  cursor={{ stroke: chartChrome.axis, strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    const row = active ? (payload?.[0]?.payload as PlannedCurveRow | undefined) : undefined;
                    return row ? (
                      <PlanTooltip
                        heading={formatIsoDate(row.date)}
                        lines={[
                          { series: "planned", label, value: row.plannedValue, pct: row.plannedPct },
                          ...(other
                            ? [{ series: "other" as const, label: other.label, value: row.otherValue, pct: row.otherPct }]
                            : []),
                        ]}
                      />
                    ) : null;
                  }}
                />
                <ReferenceLine {...todayLine(today)} />
                {other ? (
                  <Line
                    type="linear"
                    dataKey="otherValue"
                    name={other.label}
                    stroke={colours.other}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                ) : null}
                <Line
                  type="linear"
                  dataKey="plannedValue"
                  name={label}
                  stroke={colours.planned}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5, stroke: chartChrome.surface, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </PlanChartCard>
  );
}
