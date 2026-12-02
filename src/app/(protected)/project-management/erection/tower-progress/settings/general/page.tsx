"use client";

/** Settings › General: evidence rules, GPS, verification, delay threshold, watermark. */

import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import { GeneralSettingsPage } from "@/components/project-management/tower-progress/settings-general";

export default function Page() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <GeneralSettingsPage />
    </TowerProgressGuard>
  );
}
