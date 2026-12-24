"use client";

/**
 * Asks before unsaved work is lost, whichever way somebody leaves the page: by a link anywhere in
 * the app, by closing the tab, or by Back — on a phone the usual way off a page, and one that only a
 * history entry of the page's own can hold.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useBackLayer } from "@/components/project-management/controls/use-controls-url";
import { SettingsLeaveGuard } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

export function PlanLeaveGuard({ when, isSaving }: { when: boolean; isSaving: boolean }) {
  const router = useRouter();
  const [isAsking, setIsAsking] = useState(false);
  const isLeaving = useRef(false);
  const dropBackEntry = useBackLayer("unsaved", when, () => {
    if (isLeaving.current) return true;
    if (!isSaving) setIsAsking(true);
    return false;
  });

  // Saved, or put back as it was: the entry that held the page goes with the changes.
  const wasUnsaved = useRef(false);
  useEffect(() => {
    if (wasUnsaved.current && !when) dropBackEntry();
    wasUnsaved.current = when;
  }, [dropBackEntry, when]);

  return (
    <>
      <SettingsLeaveGuard when={when} />
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Leave without saving?"
        description="What you changed here has not been saved and will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Stay here"
        destructive
        onConfirm={() => {
          isLeaving.current = true;
          // Past this page's own entry as well as the one that held it open. In a tab of its own there
          // is nothing before it, so the module's front page it is.
          if (window.history.length > 2) window.history.go(-2);
          else router.push("/project-management");
        }}
      />
    </>
  );
}
