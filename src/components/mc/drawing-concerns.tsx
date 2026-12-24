"use client";

/** What the clearance screens say about drawings that are not approved yet (Settings › Checks). */

import { AlertTriangle } from "lucide-react";
import type { DrawingWatch } from "@/components/mc/use-drawing-check";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import {
  openDrawingsBrief,
  openDrawingsText,
  type DrawingCheck,
  type OpenDrawing,
} from "@/lib/project-management-drawing-check";
import { cn } from "@/lib/utils";

/**
 * One line's drawings in a table; a dash when none is open. With `onCard` the same cell is drawn on a
 * phone card, which gives the value without its heading: it then names itself, or says nothing.
 */
export function DrawingCell({ open, onCard = false }: { open: readonly OpenDrawing[]; onCard?: boolean }) {
  if (!open.length) return <span className={cn("text-muted-foreground", onCard && "hidden sm:inline")}>—</span>;
  return (
    <span className="flex items-start gap-1 whitespace-normal font-medium text-amber-800" title={openDrawingsText(open)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        {onCard ? <span className="sm:hidden">Drawing </span> : null}
        {openDrawingsBrief(open)}
      </span>
    </span>
  );
}

/** The question before a clearance goes on with a drawing that is not approved. `action`: "submit it". */
export function drawingQuestion({ concerns, isUnread }: DrawingCheck, action: string): string {
  if (isUnread) {
    return `The Master Drawing List could not be read, so it is not known whether the drawings of these items are approved. You can still ${action}.`;
  }
  return `${concerns.length === 1 ? "A drawing" : "The drawings"} of ${
    concerns.length === 1 ? "this item is" : "these items are"
  } not approved yet. You can still ${action}.`;
}

/** The lines concerned, each with its drawing and how it stands, inside a question. */
export function DrawingConcernList({ concerns }: { concerns: DrawingCheck["concerns"] }) {
  if (!concerns.length) return null;
  return (
    <ul className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      {concerns.map((concern) => (
        <li key={concern.key} className="min-w-0 break-words">
          <span className="font-medium">{concern.item}: </span>
          {concern.text}
        </li>
      ))}
    </ul>
  );
}

/** The Master Drawing List could not be read: what that means at the level in force. `action`: "submitted". */
export function DrawingLoadError({ watch, action }: { watch: DrawingWatch; action: string }) {
  if (!watch.error) return null;
  return (
    <PmLoadError
      message={`The Master Drawing List could not be read, so drawings that are not approved are not pointed out here.${
        watch.level === "stop" ? ` A clearance can only be ${action} once they are known.` : ""
      } ${watch.error}`}
      onRetry={watch.reload}
      retrying={watch.isReloading}
    />
  );
}
