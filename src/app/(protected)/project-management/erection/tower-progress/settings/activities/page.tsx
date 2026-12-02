"use client";

/** Settings › Activities: the project's activity list — order, recording style, on/off. */

import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import { ActivitiesSettingsPage } from "@/components/project-management/tower-progress/settings-activities";

export default function Page() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <ActivitiesSettingsPage />
    </TowerProgressGuard>
  );
}
