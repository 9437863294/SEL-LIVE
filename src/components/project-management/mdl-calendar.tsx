"use client";

/** The drawings on the days they are planned to start and end, and the day each was approved. */

import { useMemo } from "react";
import { AlertTriangle, Check, Flag, Play } from "lucide-react";
import type { DrawingItemRow } from "@/components/project-management/mdl-drawing-details";
import WorkplanCalendar, { type WorkplanCalendarEvent } from "@/components/project-management/workplan-calendar";
import { plannedUnits, unitLabel } from "@/lib/project-management-mdl-register";

const COLOURS = {
  start: "bg-sky-600",
  end: "bg-amber-600",
  overdue: "bg-rose-600",
  approved: "bg-emerald-600",
} as const;

const LEGEND = [
  { label: "Planned start", colorClass: COLOURS.start, icon: Play },
  { label: "Planned end", colorClass: COLOURS.end, icon: Flag },
  { label: "Overdue", colorClass: COLOURS.overdue, icon: AlertTriangle },
  { label: "Approved", colorClass: COLOURS.approved, icon: Check },
];

export default function MdlWorkplanCalendar({
  items,
  onSelect,
}: {
  items: DrawingItemRow[];
  /** With the drawing's id: the item's for its own drawing, `item:sub` for a sub-drawing. */
  onSelect: (unitId: string) => void;
}) {
  const events = useMemo<WorkplanCalendarEvent[]>(
    () =>
      plannedUnits(items).flatMap((unit) => {
        const entry = { id: unit.id, label: unitLabel(unit), detail: unit.sub ? unit.item : undefined };
        return [
          { ...entry, date: unit.plannedStartDate, colorClass: COLOURS.start },
          { ...entry, date: unit.plannedEndDate, colorClass: unit.overdue ? COLOURS.overdue : COLOURS.end },
          { ...entry, date: unit.approveDate, colorClass: COLOURS.approved },
        ].filter(({ date }) => date);
      }),
    [items],
  );

  return (
    <WorkplanCalendar
      events={events}
      onSelectEvent={onSelect}
      legend={LEGEND}
      emptyMessage="Set the planned start and end dates of the drawings and they appear here."
    />
  );
}
