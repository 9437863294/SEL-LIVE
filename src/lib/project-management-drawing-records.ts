/**
 * Reading the Master Drawing List for the check "Drawing approved before clearance", whose rules are
 * in `project-management-drawing-check.ts`.
 *
 * Always from the server: offline the cache answers with nothing at all, and a drawing nobody could
 * read would pass for an item without one.
 */

import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { MDL_COLLECTION, type MdlDrawing } from "@/lib/mdl";
import {
  STANDARD_PM_CHECKS,
  type PmCheckLevel,
  type PmCheckLevels,
} from "@/lib/project-management-checks";
import {
  drawingConcerns,
  isDrawingListed,
  openDrawings,
  type DrawingCheck,
  type DrawingRecords,
  type LineToClear,
} from "@/lib/project-management-drawing-check";
import { failureMessage } from "@/lib/project-management-supply-messages";

/** Every drawing record of a project, by BOQ item id, for what a screen shows. */
export async function loadDrawings(globalProjectId: string): Promise<Map<string, MdlDrawing>> {
  const snapshot = await getDocsFromServer(collection(db, "projects", globalProjectId, MDL_COLLECTION));
  return new Map(snapshot.docs.map((entry) => [entry.id, { ...entry.data(), id: entry.id } as MdlDrawing]));
}

/** The drawings of a few items as they are now. */
async function readDrawings(globalProjectId: string, boqItemIds: readonly string[]): Promise<DrawingRecords> {
  const listed = new Set<string>();
  const drawings = new Map<string, MdlDrawing>();
  await Promise.all(
    [...new Set(boqItemIds)].map(async (id) => {
      const [item, drawing] = await Promise.all([
        getDocFromServer(doc(db, "projects", globalProjectId, "boqItems", id)),
        getDocFromServer(doc(db, "projects", globalProjectId, MDL_COLLECTION, id)),
      ]);
      if (isDrawingListed(item.data())) listed.add(id);
      if (drawing.exists()) drawings.set(id, { ...drawing.data(), id } as MdlDrawing);
    }),
  );
  return { listed, drawings };
}

/** The level that holds now. Somebody who may not read the settings works at the standard one. */
async function readLevel(loadLevels: () => Promise<PmCheckLevels>): Promise<PmCheckLevel> {
  try {
    return (await loadLevels()).drawingBeforeClearance;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "permission-denied") {
      return STANDARD_PM_CHECKS.drawingBeforeClearance;
    }
    throw new Error(
      `Settings › Checks could not be read, so nothing was saved. ${failureMessage(error, "Check the internet, then try again.")}`,
      { cause: error },
    );
  }
}

/**
 * Asks again right before lines are cleared: how firmly drawings are checked now, and which of the
 * lines' drawings are not approved. Whoever calls it decides with `drawingRefusal` and
 * `drawingWarning`; it fails only when the level itself cannot be read.
 *
 * `loadLevels` is `loadPmChecks`.
 */
export async function checkDrawings({
  globalProjectId,
  lines,
  loadLevels,
}: {
  globalProjectId: string;
  lines: readonly LineToClear[];
  loadLevels: () => Promise<PmCheckLevels>;
}): Promise<DrawingCheck> {
  const level = await readLevel(loadLevels);
  const boqItemIds = lines.flatMap((line) => line.boqItemId || []);
  if (level === "off" || !boqItemIds.length) return { level, concerns: [], isUnread: false };
  try {
    const records = await readDrawings(globalProjectId, boqItemIds);
    return { level, concerns: drawingConcerns(lines, (id) => openDrawings(id, records)), isUnread: false };
  } catch (error) {
    console.error("The Master Drawing List could not be read before a clearance:", error);
    return { level, concerns: [], isUnread: true };
  }
}
