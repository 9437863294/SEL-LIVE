"use client";

/**
 * Planned, earned and actual cost over time.
 *
 * The plan is a line from end to end. Earned value and cost are dots at the dates they are known for,
 * joined so the eye can follow them: the registers cannot say what had been done on an earlier day,
 * so a month nobody saved has no dot, and the chart says that instead of drawing one.
 */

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
import { formatIsoDate } from "@/lib/iso-date";
import { formatPeriodKey } from "@/lib/project-control-baseline";
import type { EvmCurveRow } from "@/lib/project-control-earned-value";

const TITLE = "Planned, earned and spent";

/** What a date's figures are, where the date alone does not say. */
const pointNote = (row: EvmCurveRow): string | undefined =>
  row.isToday && row.earned !== undefined ? "Today" : row.savedPeriod ? `Saved for ${formatPeriodKey(row.savedPeriod)}` : undefined;

export function EarnedValueChart({
  curve,
  today,
  verifiedOnly,
}: {
  curve: readonly EvmCurveRow[];
  today: string;
  /** Whether saved months count verified work only. */
  verifiedOnly: boolean;
}) {
  const colours = usePlanColours();
  const [view, setView] = useState<PlanChartView>("chart");
  const rows = useMemo(() => [...curve], [curve]);
  const first = rows.at(0);
  const last = rows.at(-1);
  const hasPlan = rows.some((row) => row.planned > 0);
  const saved = rows.filter((row) => row.savedPeriod).length;
  const hasEarned = rows.some((row) => row.earned !== undefined);
  const hasCost = rows.some((row) => row.cost !== undefined);

  const about = (
    <>
      Planned value is drawn for the whole plan. Earned value has a dot for each month whose figures were saved, and
      one for today: the registers only say what is done now, so what had been done by an earlier date is known only if
      it was saved then. {verifiedOnly ? "Saved months count verified work only; today counts all of it. " : ""}
      Actual cost has a dot for each month with a cost.
    </>
  );

  if (!first || !last || !hasPlan || first.id === last.id) {
    return (
      <PlanChartCard title={TITLE} about={about} view="chart">
        <PmEmptyState
          icon={LineChartIcon}
          title="Nothing to draw yet"
          description="The plan in force has no line with a start and a finish."
        />
      </PlanChartCard>
    );
  }

  const legend = [
    { series: "planned" as const, label: "Planned value" },
    ...(hasEarned ? [{ series: "earned" as const, label: "Earned value" }] : []),
    ...(hasCost ? [{ series: "cost" as const, label: "Actual cost" }] : []),
  ];
  // What the chart cannot show, said in the open: an absent line is easily read as a zero.
  const absent = [
    saved ? "" : "No month has been saved yet, so earned value has no history to show.",
    hasCost ? "" : "No actual cost is recorded.",
  ].filter(Boolean);

  const dot = (colour: string) => ({ r: 4, fill: colour, stroke: chartChrome.surface, strokeWidth: 2 });
  const activeDot = { r: 5, stroke: chartChrome.surface, strokeWidth: 2 };

  return (
    <PlanChartCard title={TITLE} about={about} view={view} onView={setView}>
      {view === "table" ? (
        <PlanFiguresTable<EvmCurveRow>
          caption={`${TITLE}, by date`}
          rows={rows}
          columns={[
            { header: "As of", cell: (row) => formatIsoDate(row.id) },
            { header: "Planned value (₹)", cell: (row) => moneyCell(row.planned) },
            { header: "Earned value (₹)", cell: (row) => moneyCell(row.earned) },
            { header: "Actual cost (₹)", cell: (row) => moneyCell(row.cost) },
            { header: "Earned value from", cell: (row) => (row.earned === undefined ? "—" : (pointNote(row) ?? "—")) },
          ]}
        />
      ) : (
        <>
          <PlanLegend items={legend} />
          <div
            className="h-72 w-full min-w-0 sm:h-80"
            role="img"
            aria-label={`${TITLE}, from ${formatIsoDate(first.id)} to ${formatIsoDate(last.id)}. The table shows every figure.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={chartChrome.grid} vertical={false} />
                <XAxis {...timeAxis(first.id, last.id)} />
                <YAxis {...MONEY_AXIS} />
                <Tooltip
                  cursor={{ stroke: chartChrome.axis, strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    const row = active ? (payload?.[0]?.payload as EvmCurveRow | undefined) : undefined;
                    return row ? (
                      <PlanTooltip
                        heading={formatIsoDate(row.id)}
                        lines={[
                          { series: "planned", label: "Planned value", value: row.planned },
                          ...(row.earned !== undefined
                            ? [{ series: "earned" as const, label: "Earned value", value: row.earned }]
                            : []),
                          ...(row.cost !== undefined
                            ? [{ series: "cost" as const, label: "Actual cost", value: row.cost }]
                            : []),
                        ]}
                        note={pointNote(row)}
                      />
                    ) : null;
                  }}
                />
                <ReferenceLine {...todayLine(today)} />
                <Line
                  type="linear"
                  dataKey="planned"
                  name="Planned value"
                  stroke={colours.planned}
                  strokeWidth={2}
                  dot={false}
                  activeDot={activeDot}
                  isAnimationActive={false}
                />
                <Line
                  type="linear"
                  dataKey="cost"
                  name="Actual cost"
                  stroke={colours.cost}
                  strokeWidth={2}
                  connectNulls
                  dot={dot(colours.cost)}
                  activeDot={activeDot}
                  isAnimationActive={false}
                />
                <Line
                  type="linear"
                  dataKey="earned"
                  name="Earned value"
                  stroke={colours.earned}
                  strokeWidth={2}
                  connectNulls
                  dot={dot(colours.earned)}
                  activeDot={activeDot}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {absent.length ? <p className="mt-2 text-xs text-muted-foreground">{absent.join(" ")}</p> : null}
        </>
      )}
    </PlanChartCard>
  );
}
