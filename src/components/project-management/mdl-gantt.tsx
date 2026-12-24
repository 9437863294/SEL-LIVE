"use client";

/** Every drawing of the register as a bar from its planned start to its planned end. */

import { useMemo, type ReactNode } from "react";
import GanttChart, { type GanttRow } from "@/components/project-management/gantt-chart";
import type { DrawingItemRow } from "@/components/project-management/mdl-drawing-details";
import type { MdlOverallStatus } from "@/lib/mdl";
import { plannedUnits, unitLabel } from "@/lib/project-management-mdl-register";

const COLOURS: Record<MdlOverallStatus, string> = {
  Pending: "bg-slate-500",
  "In Progress": "bg-sky-700",
  Approved: "bg-emerald-700",
  "Approved with Comments": "bg-amber-700",
  Rejected: "bg-rose-600",
};

/** The bar names the state as well, so its colour is never the only sign of it. */
const LEGEND = [
  { label: "Pending", colorClass: COLOURS.Pending },
  { label: "In Progress", colorClass: COLOURS["In Progress"] },
  { label: "Approved", colorClass: COLOURS.Approved },
  { label: "Approved with Comments", colorClass: COLOURS["Approved with Comments"] },
  { label: "Rejected or overdue", colorClass: COLOURS.Rejected },
];

export default function MdlGanttChart({
  items,
  onSelect,
  emptyAction,
}: {
  items: DrawingItemRow[];
  /** With the drawing's id: the item's for its own drawing, `item:sub` for a sub-drawing. */
  onSelect: (unitId: string) => void;
  emptyAction?: ReactNode;
}) {
  // Drawings without a date are passed on as well: the chart says how many it could not draw.
  const rows = useMemo<GanttRow[]>(
    () =>
      plannedUnits(items).map((unit) => {
        const late = unit.late === null ? "" : `${unit.late.toLocaleString("en-IN")} day${unit.late === 1 ? "" : "s"} late`;
        return {
          id: unit.id,
          label: unitLabel(unit),
          sublabel: unit.sub ? unit.item : undefined,
          start: unit.plannedStartDate,
          end: unit.plannedEndDate,
          barLabel: late ? `${unit.status}, ${late}` : unit.status,
          // Never a shorter "Approved with Comments": it would read as approved without any.
          shortLabel: late || undefined,
          colorClass: unit.late === null ? COLOURS[unit.status] : COLOURS.Rejected,
        };
      }),
    [items],
  );

  return (
    <section className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <GanttChart
        rows={rows}
        onSelectRow={onSelect}
        legend={LEGEND}
        labelHeading="Drawing"
        sublabelHeading="Item"
        noun="drawing"
        emptyMessage="Set the planned start and end dates of the drawings and they are drawn here."
        emptyAction={emptyAction}
      />
    </section>
  );
}
