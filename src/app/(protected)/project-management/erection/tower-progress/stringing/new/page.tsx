"use client";

/** Record a stretch: from one Location No to another, every span in between at once. */

import { StretchFormView } from "@/components/project-management/tower-progress/stretch-form-view";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";

export default function RecordStretchPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.updateProgress} requiresLabel="recording progress">
      <StretchFormView />
    </TowerProgressGuard>
  );
}
