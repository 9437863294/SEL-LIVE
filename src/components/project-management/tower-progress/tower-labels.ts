"use client";

/**
 * Naming a tower on screen by its Location No (the user, 2026-12-02: "Tower Location No … we will use
 * this as our tower mapping"): "Loc 12 · T-037".
 *
 * A progress update carries the Location No its tower had when it was recorded, and updates made
 * before Location Nos existed carry none — so an update is named from its tower as it is now, and
 * from its own copy only when the tower is gone.
 */

import { useCallback } from "react";
import { towerLabel, type ProjectTower, type TowerProgressUpdate } from "@/lib/project-management-tower-progress";
import { useTowerProgress } from "./tower-progress-provider";

type UpdateRef = Pick<TowerProgressUpdate, "towerId" | "towerNo" | "locationNo">;

/** The Location No of an update's tower: the tower's current one, else the update's own copy. */
export function updateLocationNo(update: UpdateRef, tower: Pick<ProjectTower, "locationNo"> | undefined): string | undefined {
  return tower ? tower.locationNo : update.locationNo;
}

/** A function naming an update's tower — "Loc 12 · T-037" — from the open project's towers. */
export function useUpdateTowerLabel(): (update: UpdateRef) => string {
  const { towerById } = useTowerProgress();
  return useCallback(
    (update: UpdateRef) =>
      towerLabel({ towerNo: update.towerNo, locationNo: updateLocationNo(update, towerById(update.towerId)) }),
    [towerById],
  );
}
