"use client";

/**
 * Daily Progress settings. The page only resolves the project and the permissions; the settings
 * themselves — form, checks, save — are `DprSettingsView`, which takes everything as props. The tab
 * open lives in the address (`?tab=`, none for the first), so a refresh or a shared link lands on it.
 */

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { DPR_PERMISSION_RESOURCE } from "@/lib/project-management-dpr";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import {
  DPR_TABS,
  DprAccessDenied,
  DprLoadingState,
  DprProjectNotFound,
  dprHref,
} from "@/components/project-management/dpr/dpr-shell";
import {
  DPR_SETTINGS_AREAS,
  DprSettingsView,
  isDprSettingsArea,
  type DprSettingsArea,
} from "@/components/project-management/dpr/settings-view";

const SETTINGS_PATH = DPR_TABS.find((tab) => tab.key === "settings")!.path;
const FIRST_AREA = DPR_SETTINGS_AREAS[0].id;

export default function DprSettingsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = !isAuthLoading && can("View", DPR_PERMISSION_RESOURCE);
  const canEdit = !isAuthLoading && can("Edit Settings", DPR_PERMISSION_RESOURCE);

  const data = useDprData(mappingId, canView);

  const tabParam = searchParams?.get("tab");
  const [tab, setTab] = useState<DprSettingsArea>(() => (isDprSettingsArea(tabParam) ? tabParam : FIRST_AREA));
  const changeTab = (next: DprSettingsArea) => {
    setTab(next);
    if (mappingId) {
      router.replace(dprHref(SETTINGS_PATH, mappingId, next === FIRST_AREA ? {} : { tab: next }), { scroll: false });
    }
  };

  if (isAuthLoading || data.isResolving) return <DprLoadingState blocks={2} />;
  if (!canView) {
    return <DprAccessDenied description="You do not have permission to view daily progress." />;
  }
  if (data.notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before opening these settings."
        href="/project-management"
      />
    );
  }

  return (
    <DprSettingsView
      data={data}
      mappingId={mappingId}
      user={user}
      canEditSettings={canEdit}
      tab={tab}
      onTabChange={changeTab}
    />
  );
}
