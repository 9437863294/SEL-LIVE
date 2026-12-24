"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Flag, Play, X } from "lucide-react";
import WorkplanCalendar, { type WorkplanCalendarEvent } from "@/components/project-management/workplan-calendar";
import { todayIso } from "@/lib/iso-date";
import { poDue } from "@/lib/project-management-po-register";
import type { PurchaseOrder } from "@/lib/purchase-orders";

const COLOURS = {
  start: "bg-sky-600",
  due: "bg-amber-600",
  overdue: "bg-rose-600",
  received: "bg-emerald-600",
  cancelled: "bg-slate-500",
} as const;

/** The calendar puts the kind before each entry, for the tooltip and for a screen reader. */
const LEGEND = [
  { label: "Start", colorClass: COLOURS.start, icon: Play },
  { label: "Due", colorClass: COLOURS.due, icon: Flag },
  { label: "Overdue", colorClass: COLOURS.overdue, icon: AlertTriangle },
  { label: "Received", colorClass: COLOURS.received, icon: Check },
  { label: "Cancelled", colorClass: COLOURS.cancelled, icon: X },
];

export default function PoWorkplanCalendar({
  purchaseOrders,
  onSelectPo,
}: {
  purchaseOrders: readonly PurchaseOrder[];
  onSelectPo: (poId: string) => void;
}) {
  const [today] = useState(todayIso);

  const events = useMemo<WorkplanCalendarEvent[]>(() => {
    const list: WorkplanCalendarEvent[] = [];
    for (const po of purchaseOrders) {
      const entry = { id: po.id, label: po.poNumber, detail: po.vendorName };
      const isCancelled = po.status === "Cancelled";
      if (po.startDate) {
        list.push({ ...entry, date: po.startDate, colorClass: isCancelled ? COLOURS.cancelled : COLOURS.start });
      }
      if (po.endDate) {
        const kind = isCancelled
          ? "cancelled"
          : po.status === "Received"
            ? "received"
            : poDue(po, today).kind === "overdue"
              ? "overdue"
              : "due";
        list.push({ ...entry, date: po.endDate, colorClass: COLOURS[kind] });
      }
    }
    return list;
  }, [purchaseOrders, today]);

  const undated = purchaseOrders.filter((po) => !po.startDate && !po.endDate).length;

  return (
    <div className="space-y-2">
      <WorkplanCalendar
        events={events}
        onSelectEvent={onSelectPo}
        legend={LEGEND}
        emptyMessage="Set the start and end dates of the orders and they appear here."
      />
      {undated ? (
        <p className="px-1 text-xs text-muted-foreground">
          {undated === 1
            ? "1 order has no start or end date, so it is not on the calendar."
            : `${undated.toLocaleString("en-IN")} orders have no start or end date, so they are not on the calendar.`}
        </p>
      ) : null}
    </div>
  );
}
