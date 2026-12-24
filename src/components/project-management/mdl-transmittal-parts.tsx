"use client";

/** What the screens of the drawing transmittals share: where one is opened, and how its status looks. */

import { StatusBadge } from "@/components/shared/status-badge";
import type { TransmittalStatus } from "@/lib/project-management-mdl-transmittals";

const BASE = "/project-management/mdl";

/** Its cover sheet, on a page of its own. */
export const transmittalPrintHref = (mappingId: string, id: string) =>
  `${BASE}/transmittals/${encodeURIComponent(id)}/print?project=${encodeURIComponent(mappingId)}`;

/** Its record on the register of transmittals. */
export const transmittalHref = (mappingId: string, id: string) =>
  `${BASE}?project=${encodeURIComponent(mappingId)}&view=transmittals&transmittal=${encodeURIComponent(id)}`;

/** Amber while the other side has not confirmed it, green once somebody has. */
export function TransmittalStatusBadge({ status, className }: { status: TransmittalStatus; className?: string }) {
  return <StatusBadge status={status} tone={status === "Acknowledged" ? "success" : "warning"} className={className} />;
}
