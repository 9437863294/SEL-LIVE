"use client";

/**
 * Per-project Tower Progress settings: the hub (`settings-view.tsx`), with one page per area under
 * it — General, Activities (and one page per activity), Tower fields and Field control. A link from
 * before the hub (`?tab=control`) is sent on to the matching page.
 */

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import {
  TowerProgressGuard,
  TowerProgressLoading,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import { TowerSettingsHubView } from "@/components/project-management/tower-progress/settings-view";
import {
  isTowerSettingsArea,
  towerSettingsArea,
  towerSettingsHref,
} from "@/components/project-management/tower-progress/settings-editor";

export default function TowerProgressSettingsPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <SettingsHubScreen />
    </TowerProgressGuard>
  );
}

function SettingsHubScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { mappingId } = useTowerProgress();
  const tab = searchParams?.get("tab");
  const target = isTowerSettingsArea(tab) ? towerSettingsHref(mappingId, towerSettingsArea(tab).segment) : null;

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  if (target) return <TowerProgressLoading tiles={4} />;
  return <TowerSettingsHubView />;
}
