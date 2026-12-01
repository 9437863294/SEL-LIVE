"use client";

/** Add towers — many at once: rows, a numbered series, a paste from Excel, or a file import. */

import { AddTowersView } from "@/components/project-management/tower-progress/add-towers-view";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";

export default function AddTowersPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.addTower} requiresLabel="adding towers">
      <AddTowersView />
    </TowerProgressGuard>
  );
}
