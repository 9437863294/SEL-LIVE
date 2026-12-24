"use client";

/**
 * Settings › Field Control — the container: permissions, the saved settings, and the save. The
 * screen itself is `FieldControlView`, which only renders and calls back.
 *
 * The fields are only shown once the saved settings have really been read. Showing the standard
 * fields in their place would look the same, and one press of Save would undo what was set up.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { doc, getDocFromServer, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { setDoc } from "@/lib/firestore-safe-writes";
import { logUserActivity } from "@/lib/activity-logger";
import { useAuth } from "@/components/auth/AuthProvider";
import { FieldControlView, type FieldControlSaveResult } from "@/components/project-management/field-control-view";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_FIELD_CONTROL_DOC_ID, PM_SETTINGS_COLLECTION } from "@/components/project-management/use-field-control";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { PM_FORM_KEYS, PM_FORM_REGISTRY } from "@/lib/project-management-field-registry";
import {
  applyFieldChanges,
  fieldChangesForLog,
  fieldControlPatch,
  movedFields,
  readFieldControl,
  type FieldChange,
  type FieldControlValues,
} from "@/lib/project-management-settings-fields";

const SETTINGS_PERMISSION = "Project Management.Settings";

const settingsRef = () => doc(db, PM_SETTINGS_COLLECTION, PM_FIELD_CONTROL_DOC_ID);

/** The settings as the server has them now; the standard ones only where nothing was ever saved. */
const readSettings = async (): Promise<FieldControlValues> =>
  readFieldControl((await getDocFromServer(settingsRef())).data());

export default function ProjectManagementFieldControlSettings() {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { toast } = useToast();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  // A sub-module's Settings page links here for its own form.
  const asked = useSearchParams()?.get("form");
  const startAt = PM_FORM_KEYS.find((form) => form === asked);
  // Changing the forms is its own grant, not part of Settings › Edit. Whoever holds it may also open
  // the page without Settings › View.
  const canEdit = can("Manage Field Control", SETTINGS_PERMISSION);
  const canView = can("View", SETTINGS_PERMISSION) || canEdit;

  /** Null until they have been read. */
  const [saved, setSaved] = useState<FieldControlValues | null>(null);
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
        console.error("Failed to load the Project Management field control:", error);
        setHasFailed(true);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  const handleSave = async (changes: readonly FieldChange[]): Promise<FieldControlSaveResult> => {
    if (!canEdit) return { saved: false, message: "You do not have permission to change the forms." };
    try {
      const now = await readSettings();
      const moved = movedFields(changes, now);
      if (moved.length) {
        setSaved(now);
        const { field, form } = moved[0];
        const others = moved.length > 1 ? ` and ${moved.length - 1} more` : "";
        return {
          saved: false,
          message: `Somebody else has just changed “${field.defaultLabel}” of “${PM_FORM_REGISTRY[form].title}”${others}. What they saved is in the list now, with your changes on top: check it, then save again.`,
        };
      }
      await setDoc(settingsRef(), { ...fieldControlPatch(changes), updatedAt: serverTimestamp() }, { merge: true });
      setSaved(applyFieldChanges(now, changes));
      if (user) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Update Field Control",
          details: { changes: fieldChangesForLog(changes) },
        });
      }
    } catch (error) {
      console.error("Failed to save the Project Management field control:", error);
      return { saved: false, message: "The changes could not be saved. Check your connection and try again." };
    }
    toast({ title: "Forms updated" });
    return { saved: true };
  };

  const page = (body: ReactNode) => (
    <>
      <PageHeader
        title="Field Control"
        icon={SlidersHorizontal}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {body}
    </>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="view the Project Management settings" />);

  if (saved) {
    return page(
      <FieldControlView saved={saved} canEdit={canEdit} startAt={startAt} onSave={handleSave} />,
    );
  }

  if (hasFailed) {
    return page(
      <PmLoadError
        message="The forms' settings could not be loaded. They are not shown, so that nothing is saved over them by mistake."
        retrying={isFetching}
        onRetry={() => setLoads((count) => count + 1)}
      />,
    );
  }

  return page(
    <div role="status" aria-label="Loading the forms" className="space-y-3">
      <Skeleton className="h-10 w-full rounded-xl sm:w-64" />
      {PM_FORM_KEYS.map((form) => (
        <Skeleton key={form} className="h-16 rounded-2xl" />
      ))}
    </div>,
  );
}
