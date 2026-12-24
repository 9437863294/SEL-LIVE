"use client";

/**
 * Settings › Checks — the container: permissions, the saved levels, and the save. The screen itself
 * is `ChecksSettingsView`, which only renders and calls back.
 *
 * The checks are only shown once the saved levels have really been read. Showing the standard ones in
 * their place would look the same, and one press of Save could loosen what was set up.
 */

import { useEffect, useState, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { doc, serverTimestamp } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { ChecksSettingsView, type ChecksSaveResult } from "@/components/project-management/checks-settings-view";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_SETTINGS_COLLECTION } from "@/components/project-management/use-field-control";
import { loadPmChecks } from "@/components/project-management/use-pm-checks";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { setDoc } from "@/lib/firestore-safe-writes";
import {
  PM_CHECKS_DOC_ID,
  movedPmChecks,
  type PmCheckKey,
  type PmCheckLevels,
} from "@/lib/project-management-checks";

const SETTINGS_PERMISSION = "Project Management.Settings";

export default function ProjectManagementChecksPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { user } = useAuth();
  const { toast } = useToast();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const canView = can("View", SETTINGS_PERMISSION);
  const canEdit = can("Edit", SETTINGS_PERMISSION);

  /** Null until they have been read. */
  const [saved, setSaved] = useState<PmCheckLevels | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;
    const load = async () => {
      setIsFetching(true);
      try {
        const levels = await loadPmChecks();
        if (isStale) return;
        setSaved(levels);
        setHasFailed(false);
      } catch (error) {
        if (isStale) return;
        console.error("Failed to load the Project Management checks:", error);
        setHasFailed(true);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  const handleSave = async (levels: PmCheckLevels, changed: readonly PmCheckKey[]): Promise<ChecksSaveResult> => {
    if (!canEdit || !saved) return { saved: false, message: "You do not have permission to change the checks." };
    try {
      const now = await loadPmChecks();
      if (movedPmChecks(changed, saved, now).length) {
        setSaved(now);
        return {
          saved: false,
          message: "Somebody else has just changed this. The level they saved is shown beside yours: check it, then save again.",
        };
      }
      const changes = Object.fromEntries(changed.map((key) => [key, levels[key]]));
      await setDoc(
        doc(db, PM_SETTINGS_COLLECTION, PM_CHECKS_DOC_ID),
        { ...changes, updatedAt: serverTimestamp() },
        { merge: true },
      );
      setSaved({ ...now, ...changes });
      if (user) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Update Checks",
          details: { changes: Object.fromEntries(changed.map((key) => [key, { from: now[key], to: levels[key] }])) },
        });
      }
    } catch (error) {
      console.error("Failed to save the Project Management checks:", error);
      return { saved: false, message: "The checks could not be saved. Check your connection and try again." };
    }
    toast({ title: "Checks saved" });
    return { saved: true };
  };

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Checks"
        icon={ShieldCheck}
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

  if (saved) return page(<ChecksSettingsView saved={saved} canEdit={canEdit} onSave={handleSave} />);

  if (hasFailed) {
    return page(
      <PmLoadError
        message="The checks could not be loaded. They are not shown, so that nothing is saved over them by mistake."
        retrying={isFetching}
        onRetry={() => setLoads((count) => count + 1)}
      />,
    );
  }

  return page(
    <div role="status" aria-label="Loading the checks" className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Skeleton className="h-56 rounded-2xl" />
      <Skeleton className="h-56 rounded-2xl" />
    </div>,
  );
}
