"use client";

/**
 * Settings › Activities › one activity, on a page of its own (`new` adds one). Keyed on the
 * address, so moving from one activity to another — or from `new` to the activity just saved —
 * starts its form afresh.
 */

import { useParams } from "next/navigation";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import { ActivityEditorView } from "@/components/project-management/tower-progress/settings-activity-editor";

export default function Page() {
  const { permissions } = useTowerProgress();
  const params = useParams<{ activityKey: string }>();
  const activityKey = decodeURIComponent(String(params?.activityKey ?? ""));
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <ActivityEditorView key={activityKey} activityKey={activityKey} />
    </TowerProgressGuard>
  );
}
