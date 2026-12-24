"use client";

/**
 * Settings › Checks, "Drawing approved before clearance", on the clearance screens.
 *
 * `useDrawingWatch` is what a screen shows: the drawings as they were when it was opened. A save asks
 * again with `checkDrawingsNow`, because a drawing may have been approved, or a "Stop" set, since.
 */

import { useCallback } from "react";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { loadPmChecks, usePmChecks } from "@/components/project-management/use-pm-checks";
import type { PmCheckLevel } from "@/lib/project-management-checks";
import {
  openDrawings,
  type DrawingCheck,
  type LineToClear,
  type OpenDrawing,
} from "@/lib/project-management-drawing-check";
import { checkDrawings, loadDrawings } from "@/lib/project-management-drawing-records";
import type { McWorkspace } from "@/lib/project-management-mc-service";

export interface DrawingWatch {
  level: PmCheckLevel;
  /** The drawings of a BOQ item that are not approved; none while that is not known. */
  openOf: (boqItemId: string | undefined) => OpenDrawing[];
  /** Why the Master Drawing List could not be read; null when it was, or need not be. */
  error: string | null;
  isReloading: boolean;
  reload: () => void;
}

export function useDrawingWatch(globalProjectId: string, workspace: McWorkspace | null): DrawingWatch {
  const { checks, isLoading } = usePmChecks();
  const level = checks.drawingBeforeClearance;
  const listed = workspace?.drawingItemIds;
  // A project with nothing on the Master Drawing List has nothing to read either.
  const isNeeded = !isLoading && level !== "off" && Boolean(listed?.size);

  const load = useCallback(() => loadDrawings(globalProjectId), [globalProjectId]);
  const { data, error, isReloading, reload } = useProjectLoad(
    isNeeded && globalProjectId ? `${globalProjectId}/drawings` : "",
    load,
  );
  const openOf = useCallback(
    (boqItemId: string | undefined) =>
      listed && data ? openDrawings(boqItemId, { listed, drawings: data }) : [],
    [listed, data],
  );
  return { level, openOf, error, isReloading, reload };
}

/** The same question as the server answers it now, right before a clearance is submitted or approved. */
export const checkDrawingsNow = (
  globalProjectId: string,
  lines: readonly LineToClear[],
): Promise<DrawingCheck> => checkDrawings({ globalProjectId, lines, loadLevels: loadPmChecks });
