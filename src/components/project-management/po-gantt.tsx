"use client";

import { useMemo, useState } from "react";
import GanttChart, { type GanttRow } from "@/components/project-management/gantt-chart";
import { todayIso } from "@/lib/iso-date";
import { poDue } from "@/lib/project-management-po-register";
import type { POStatus, PurchaseOrder } from "@/lib/purchase-orders";

/** The bar also names the status, so the colour is never the only thing that says it. */
const BAR_COLOURS: Record<POStatus, string> = {
  Draft: "bg-slate-500",
  Issued: "bg-sky-700",
  Received: "bg-emerald-700",
  // Pale, as an order that no longer counts, so its words are dark instead of white.
  Cancelled: "bg-slate-300 text-slate-800",
};
const OVERDUE_COLOUR = "bg-rose-600";

const LEGEND = [
  { label: "Draft", colorClass: BAR_COLOURS.Draft },
  { label: "Issued", colorClass: BAR_COLOURS.Issued },
  { label: "Received", colorClass: BAR_COLOURS.Received },
  { label: "Overdue", colorClass: OVERDUE_COLOUR },
  { label: "Cancelled", colorClass: BAR_COLOURS.Cancelled },
];

export default function PoGanttChart({
  purchaseOrders,
  onSelectPo,
}: {
  purchaseOrders: readonly PurchaseOrder[];
  onSelectPo: (poId: string) => void;
}) {
  const [today] = useState(todayIso);
  // Orders without a date are passed on as well: the chart says how many it could not draw.
  const rows = useMemo<GanttRow[]>(
    () =>
      purchaseOrders.map((po) => {
        const due = poDue(po, today);
        const isLate = due.kind === "overdue";
        return {
          id: po.id,
          label: po.poNumber,
          sublabel: po.vendorName,
          start: po.startDate ?? "",
          end: po.endDate ?? "",
          barLabel: isLate ? `${po.status}, ${due.text.toLowerCase()}` : po.status,
          colorClass: isLate ? OVERDUE_COLOUR : (BAR_COLOURS[po.status] ?? BAR_COLOURS.Draft),
        };
      }),
    [purchaseOrders, today],
  );

  return (
    <GanttChart
      rows={rows}
      onSelectRow={onSelectPo}
      legend={LEGEND}
      labelHeading="PO Number"
      sublabelHeading="Vendor"
      noun="order"
      emptyMessage="Set the start and end dates of the orders and they are drawn here."
    />
  );
}
