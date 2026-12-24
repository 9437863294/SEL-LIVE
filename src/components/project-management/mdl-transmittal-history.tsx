"use client";

/**
 * On a drawing's record: the transmittals it went out on, and at which revision each time. Read by
 * itself when the record is opened, so the record is there at once and stays when this cannot be read.
 */

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useLoaded } from "@/components/project-management/mdl-data";
import { transmittalHref, TransmittalStatusBadge } from "@/components/project-management/mdl-transmittal-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMdlDate } from "@/lib/mdl";
import { loadTransmittalsOf } from "@/lib/project-management-mdl-transmittal-service";
import type { DrawingTransmittal } from "@/lib/project-management-mdl-transmittals";

/** `project/drawing`: neither id can hold a slash. */
const load = (key: string): Promise<DrawingTransmittal[]> => {
  const slash = key.indexOf("/");
  return loadTransmittalsOf(key.slice(0, slash), key.slice(slash + 1));
};

export function MdlTransmittalHistory({
  projectId,
  mappingId,
  drawingId,
  onLeave,
}: {
  /** The ERP project. */
  projectId: string;
  mappingId: string;
  /** Its id on the register. */
  drawingId: string;
  /** Called when a transmittal is opened from here: the record closes. */
  onLeave: () => void;
}) {
  const { data, error, isFetching, isLoading, reload } = useLoaded(`${projectId}/${drawingId}`, true, load);

  if (isLoading) {
    return (
      <div role="status">
        <span className="sr-only">Loading the transmittals…</span>
        <Skeleton className="h-11 w-full rounded-xl" />
      </div>
    );
  }
  if (!data) {
    return error ? (
      <PmLoadError message={`The transmittals could not be loaded. ${error}`} onRetry={reload} retrying={isFetching} />
    ) : null;
  }
  if (!data.length) return <p className="text-sm text-muted-foreground">It has not gone out on a transmittal yet.</p>;
  return (
    <ul className="divide-y rounded-xl border border-border/60">
      {data.map((entry) => {
        const line = entry.drawings.find((sent) => sent.drawingId === drawingId);
        return (
          <li key={entry.id}>
            <Link
              href={transmittalHref(mappingId, entry.id)}
              onClick={(event) => {
                // Held down, these open it in a new tab: the record stays.
                if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onLeave();
              }}
              className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="grid min-w-0 flex-1 grid-cols-2 items-center gap-x-3 gap-y-1 sm:grid-cols-[11rem_6rem_minmax(0,1fr)_7.5rem_6rem]">
                <span className="col-span-2 font-medium tabular-nums [overflow-wrap:anywhere] sm:col-span-1">{entry.transmittalNo}</span>
                <span className="text-muted-foreground">{formatMdlDate(entry.transmittalDate)}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{entry.recipientName || "—"}</span>
                <span className="text-muted-foreground">{entry.purpose || "—"}</span>
                <span className="font-semibold">{line?.revision || "—"}</span>
              </span>
              <TransmittalStatusBadge status={entry.status} className="shrink-0" />
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
