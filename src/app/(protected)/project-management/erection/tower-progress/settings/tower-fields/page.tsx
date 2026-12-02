"use client";

/** Settings › Tower fields: the project's own fields on every tower. */

import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import { TowerFieldsSettingsPage } from "@/components/project-management/tower-progress/settings-tower-fields";

export default function Page() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <TowerFieldsSettingsPage />
    </TowerProgressGuard>
  );
}
