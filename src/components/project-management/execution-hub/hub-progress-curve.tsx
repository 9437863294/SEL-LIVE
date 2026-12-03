"use client";

/**
 * The hub's "Planned vs actual" card — the scope's cumulative progress by value, week by week:
 * planned (Daily Progress projections), actual (Daily Progress entries) and JMC certified, each a
 * share of the scope's BOQ value. Ported from the Civil hub so both scopes read the same way.
 */

import { Activity } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { chartChrome } from "@/components/ui/chart";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import {
  EXECUTION_HUB_THEMES,
  HUB_RANGES,
  HUB_SERIES_COLORS,
  formatHubPct,
  type HubProgressCurveProps,
  type HubRangeKey,
} from "./hub-shared";

const isRangeKey = (value: string): value is HubRangeKey =>
  HUB_RANGES.some((range) => range.key === value);

export function HubProgressCurve({
  scope,
  points,
  hasData,
  isLoading,
  rangeKey,
  onRangeChange,
}: HubProgressCurveProps) {
  const theme = EXECUTION_HUB_THEMES[scope];
  // One curve per scope on a page, so the scope keeps the gradient id unique without useId (whose
  // colons would have to be escaped inside url(#…)).
  const gradientId = `hubActual${scope}`;

  return (
    <Card className="border-border/60">
      <CardHeader className="flex-row flex-wrap items-center gap-3 space-y-0 border-b border-border/50 p-4">
        <div className="min-w-0 flex-1">
          <CardTitle className="text-[15px] font-bold">Planned vs actual</CardTitle>
          <CardDescription className="text-xs">
            Cumulative {theme.title.toLowerCase()} progress by value, week by week
          </CardDescription>
        </div>
        <Tabs
          value={rangeKey}
          onValueChange={(next) => {
            if (isRangeKey(next)) onRangeChange(next);
          }}
        >
          <TabsList className="h-8">
            {HUB_RANGES.map((range) => (
              <TabsTrigger key={range.key} value={range.key} className="text-xs">
                {range.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent className="p-4">
        {isLoading ? (
          <Skeleton className="h-64 w-full rounded-lg" />
        ) : !hasData ? (
          <PmEmptyState
            icon={Activity}
            title="Nothing to plot yet"
            description="Set a projection and record a day's progress, and the curve builds itself."
          />
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={HUB_SERIES_COLORS.actual} stopOpacity={0.3} />
                    <stop offset="95%" stopColor={HUB_SERIES_COLORS.actual} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  stroke={chartChrome.axis}
                  tick={{ fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <YAxis stroke={chartChrome.axis} tick={{ fontSize: 11 }} width={44} unit="%" />
                <Tooltip
                  cursor={chartChrome.cursor}
                  {...chartChrome.tooltip}
                  formatter={(value: number | string) => formatHubPct(Number(value))}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  name="Planned"
                  dataKey="plannedPct"
                  stroke={HUB_SERIES_COLORS.planned}
                  strokeWidth={2}
                  strokeDasharray="5 5"
                  dot={false}
                />
                <Area
                  type="monotone"
                  name="Actual"
                  dataKey="actualPct"
                  stroke={HUB_SERIES_COLORS.actual}
                  strokeWidth={2.5}
                  fill={`url(#${gradientId})`}
                />
                <Line
                  type="monotone"
                  name="JMC certified"
                  dataKey="certifiedPct"
                  stroke={HUB_SERIES_COLORS.certified}
                  strokeWidth={2}
                  dot={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
