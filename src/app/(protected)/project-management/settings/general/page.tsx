"use client";

/**
 * Settings › General Settings — the container: permissions, the saved values, and the save. The
 * screen itself is `GeneralSettingsView`, which only renders and calls back.
 *
 * The form is only shown once the saved values have really been read. Showing the standard values in
 * their place would look the same, and one press of Save would write them over what every project
 * works with.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { doc, getDocFromServer, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { setDoc } from "@/lib/firestore-safe-writes";
import { logUserActivity } from "@/lib/activity-logger";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  GeneralSettingsView,
  type GeneralSaveResult,
} from "@/components/project-management/general-settings-view";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_SETTINGS_COLLECTION } from "@/components/project-management/use-field-control";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import {
  movedGeneralSettings,
  readGeneralSettings,
  type GeneralSettingKey,
  type GeneralSettingsValues,
} from "@/lib/project-management-settings-general";

const SETTINGS_PERMISSION = "Project Management.Settings";
const GENERAL_SETTINGS_DOC = "general";

const settingsRef = () => doc(db, PM_SETTINGS_COLLECTION, GENERAL_SETTINGS_DOC);

/** The values as the server has them now; the standard ones only when nothing was ever saved. */
const readSettings = async (): Promise<GeneralSettingsValues> =>
  readGeneralSettings((await getDocFromServer(settingsRef())).data());

export default function ProjectManagementGeneralSettingsPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { user } = useAuth();
  const { toast } = useToast();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const canView = can("View", SETTINGS_PERMISSION);
  const canEdit = can("Edit", SETTINGS_PERMISSION);

  /** Null until they have been read. */
  const [saved, setSaved] = useState<GeneralSettingsValues | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;
    const load = async () => {
      setIsFetching(true);
      try {
        const values = await readSettings();
        if (isStale) return;
        setSaved(values);
        setHasFailed(false);
      } catch (error) {
        if (isStale) return;
        console.error("Failed to load the Project Management general settings:", error);
        setHasFailed(true);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  const handleSave = async (
    values: GeneralSettingsValues,
    changed: readonly GeneralSettingKey[],
  ): Promise<GeneralSaveResult> => {
    if (!canEdit || !saved) return { saved: false, message: "You do not have permission to change these settings." };
    try {
      const now = await readSettings();
      if (movedGeneralSettings(changed, saved, now).length) {
        setSaved(now);
        return {
          saved: false,
          message: "Somebody else has just changed this. The value they saved is shown beside yours: check it, then save again.",
        };
      }
      const changes = Object.fromEntries(changed.map((key) => [key, values[key]]));
      await setDoc(settingsRef(), { ...changes, updatedAt: serverTimestamp() }, { merge: true });
      setSaved({ ...now, ...changes });
      if (user) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Update General Settings",
          details: {
            changes: Object.fromEntries(changed.map((key) => [key, { from: now[key], to: values[key] }])),
          },
        });
      }
    } catch (error) {
      console.error("Failed to save the Project Management general settings:", error);
      return { saved: false, message: "The settings could not be saved. Check your connection and try again." };
    }
    toast({ title: "Settings saved" });
    return { saved: true };
  };

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="General settings"
        icon={Settings2}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="view the Project Management settings" />);

  if (saved) return page(<GeneralSettingsView saved={saved} canEdit={canEdit} onSave={handleSave} />);

  if (hasFailed) {
    return page(
      <PmLoadError
        message="The settings could not be loaded. They are not shown, so that nothing is saved over them by mistake."
        retrying={isFetching}
        onRetry={() => setLoads((count) => count + 1)}
      />,
    );
  }

  return page(
    <div role="status" aria-label="Loading settings" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Skeleton className="h-64 rounded-2xl" />
      <Skeleton className="h-64 rounded-2xl" />
    </div>,
  );
}
