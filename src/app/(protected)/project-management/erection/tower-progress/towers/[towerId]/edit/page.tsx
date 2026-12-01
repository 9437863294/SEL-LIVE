"use client";

/** Edit one tower's details on a full page. */

import { TowerEditView } from "@/components/project-management/tower-progress/tower-form-edit-view";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";

export default function EditTowerPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.editTower} requiresLabel="editing towers">
      <TowerEditView />
    </TowerProgressGuard>
  );
}
