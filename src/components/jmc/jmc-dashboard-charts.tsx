"use client";

/**
 * The JMC dashboard's two charts over time: JMCs raised, and the value certified on them.
 *
 * The chart setup itself is shared (`module-dashboard-charts.tsx`) — MVAC's dashboard plots the
 * same two shapes with quantity in place of money — so this file is only JMC's vocabulary and the
 * mapping from its month reading onto the shared series. A month's certified value is that of the JMCs
 * raised in it, whenever it was certified, which is what the second title says.
 */

import {
  ModuleTrendCharts,
  type ModuleTrendMonth,
} from "@/components/project-management/module-dashboard-charts";
import { shortJmcAmount, type JmcMonthReading } from "@/lib/project-management-jmc-dashboard";

export function JmcDashboardCharts({ months }: { months: readonly JmcMonthReading[] }) {
  const series: ModuleTrendMonth[] = months.map((month) => ({
    key: month.key,
    label: month.label,
    count: month.raised,
    value: month.certifiedValue,
  }));

  return (
    <ModuleTrendCharts
      months={series}
      countTitle="JMCs raised each month"
      countLabel="Raised"
      countEmpty="No JMC was raised in the last six months."
      valueTitle="Certified value, by the month the JMC was raised"
      valueLabel="Certified"
      valueEmpty="Nothing is certified on the JMCs of the last six months."
      formatValue={shortJmcAmount}
    />
  );
}
