"use client";

/** Settings › Field control: the standard fields of the tower and progress forms. */

import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import { FieldControlSettingsPage } from "@/components/project-management/tower-progress/settings-field-control";

export default function Page() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <FieldControlSettingsPage />
    </TowerProgressGuard>
  );
}
