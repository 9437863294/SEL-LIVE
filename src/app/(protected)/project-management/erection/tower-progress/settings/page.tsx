"use client";

/**
 * Per-project Tower Progress settings: General (evidence rules, delay threshold, watermark),
 * Activities (the project's own list, recording styles, photographs and progress fields), Tower fields (its
 * own fields on every tower) and Field control (the built-in form fields). The view is
 * `settings-view.tsx`; this page resolves the open tab from `?tab=` and keeps it there.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { towerProgressHref } from "@/lib/project-management-tower-progress";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  TOWER_SETTINGS_AREAS,
  TowerSettingsView,
  isTowerSettingsArea,
  type TowerSettingsArea,
} from "@/components/project-management/tower-progress/settings-view";

const FIRST_AREA = TOWER_SETTINGS_AREAS[0].id;

export default function TowerProgressSettingsPage() {
  const { permissions } = useTowerProgress();
  return (
    <TowerProgressGuard requires={permissions.viewSettings} requiresLabel="Tower Progress settings">
      <SettingsScreen />
    </TowerProgressGuard>
  );
}

function SettingsScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { mappingId } = useTowerProgress();
  const tabParam = searchParams?.get("tab");
  const [tab, setTab] = useState<TowerSettingsArea>(() => (isTowerSettingsArea(tabParam) ? tabParam : FIRST_AREA));

  const changeTab = (next: TowerSettingsArea) => {
    setTab(next);
    const href = towerProgressHref(mappingId, "settings");
    router.replace(next === FIRST_AREA ? href : `${href}&tab=${next}`, { scroll: false });
  };

  return <TowerSettingsView tab={tab} onTabChange={changeTab} />;
}
