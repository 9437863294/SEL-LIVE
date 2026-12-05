"use client";

/**
 * The files attached under an activity's document slots (Settings › Activities › Documents — the
 * user, 2026-12-05: "upload multiple file against activity … configured here"), as they show once
 * uploaded: links in a timeline entry, and a count in a table cell that opens the list.
 *
 * Every file opens in a new tab; the browser shows a PDF or picture and downloads the rest, under the
 * name it was uploaded with.
 */

import { FileText, Paperclip } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatFileSize, formatTowerDate, type TowerDocument } from "@/lib/project-management-tower-progress";
import type { TowerDocumentEntry } from "@/lib/project-management-tower-reports";

/** One file as a link: icon, name, size — and the slot it was filed under, when asked. */
function DocumentLink({ document, showSlot }: { document: TowerDocument; showSlot?: boolean }) {
  return (
    <a
      href={document.url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${document.slotLabel}: ${document.fileName}`}
      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-muted px-2 py-1 text-[11px] font-medium transition-colors hover:bg-muted/60"
    >
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate hover:underline">{document.fileName}</span>
      {showSlot ? <span className="shrink-0 font-normal text-muted-foreground">{document.slotLabel}</span> : null}
      <span className="shrink-0 font-normal tabular-nums text-muted-foreground">{formatFileSize(document.fileSize)}</span>
    </a>
  );
}

/** An update's files, as a row of links (a timeline entry). */
export function TowerDocumentLinks({
  documents,
  className,
}: {
  documents: readonly TowerDocument[];
  className?: string;
}) {
  if (!documents.length) return null;
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)} aria-label="Documents">
      {documents.map((document) => (
        <li key={document.id} className="min-w-0 max-w-full">
          <DocumentLink document={document} showSlot />
        </li>
      ))}
    </ul>
  );
}

/**
 * A table cell's view of one activity's files on one tower: the count, which opens the list. A dash
 * when there are none. Uncontrolled, so the copy a phone card renders opens on its own.
 */
export function TowerDocumentsCell({ entries, title }: { entries: readonly TowerDocumentEntry[]; title: string }) {
  if (!entries.length) return <span className="text-muted-foreground">—</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-1.5 py-0.5 text-xs font-semibold tabular-nums transition-colors hover:bg-muted"
          aria-label={`${entries.length} document${entries.length === 1 ? "" : "s"}: ${title}`}
        >
          <Paperclip className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          {entries.length}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <p className="border-b border-border/60 px-3 py-2 text-xs font-bold">{title}</p>
        <ul className="max-h-72 space-y-1.5 overflow-y-auto p-2">
          {entries.map((entry) => (
            <li key={`${entry.updateId}-${entry.document.id}`} className="flex min-w-0 items-center gap-2">
              <DocumentLink document={entry.document} showSlot />
              <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                {formatTowerDate(entry.progressDate)}
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
