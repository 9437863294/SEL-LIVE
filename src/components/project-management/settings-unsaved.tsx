"use client";

/**
 * What stands between unsaved work and losing it, for the Project Management settings screens: a
 * question before leaving the page or closing a dialog, and the bar that says how much is unsaved.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { Button } from "@/components/ui/button";

/**
 * Asks before a link in the app is followed while something is unsaved, and before the tab is closed
 * or reloaded. The link that was clicked is clicked again once the person agrees, so a back arrow
 * still goes back the way it always does. The browser's own Back button cannot be held.
 */
export function SettingsLeaveGuard({ when }: { when: boolean }) {
  const router = useRouter();
  const [isAsking, setIsAsking] = useState(false);
  const link = useRef<HTMLAnchorElement | null>(null);
  const isLeaving = useRef(false);

  useUnsavedGuard(when);

  useEffect(() => {
    if (!when) return;
    const ask = (event: MouseEvent) => {
      if (isLeaving.current || event.button !== 0) return;
      // A new tab leaves this page as it is.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || (anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      const to = new URL(anchor.href, window.location.href);
      if (to.origin !== window.location.origin) return;
      if (to.pathname === window.location.pathname && to.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      link.current = anchor;
      setIsAsking(true);
    };
    // Capture, so it is asked before the link's own handler has started the navigation.
    document.addEventListener("click", ask, true);
    return () => document.removeEventListener("click", ask, true);
  }, [when]);

  const leave = () => {
    const anchor = link.current;
    link.current = null;
    if (!anchor) return;
    isLeaving.current = true;
    if (anchor.isConnected) {
      anchor.click();
    } else {
      const to = new URL(anchor.href, window.location.href);
      router.push(`${to.pathname}${to.search}${to.hash}`);
    }
    isLeaving.current = false;
  };

  return (
    <ConfirmDialog
      open={isAsking}
      onOpenChange={setIsAsking}
      title="Leave without saving?"
      description="What you changed here has not been saved and will be lost."
      confirmLabel="Leave without saving"
      cancelLabel="Stay here"
      destructive
      onConfirm={leave}
    />
  );
}

/**
 * Closing a dialog that holds something typed: Cancel, ×, Esc and a click outside all go through
 * `requestClose`, which asks first — and does nothing while the dialog is saving.
 */
export function useGuardedClose({
  isDirty,
  isSaving,
  onClose,
}: {
  isDirty: boolean;
  isSaving: boolean;
  onClose: () => void;
}): { requestClose: () => void; question: ReactNode } {
  const [isAsking, setIsAsking] = useState(false);
  return {
    requestClose: () => {
      if (isSaving) return;
      if (isDirty) setIsAsking(true);
      else onClose();
    },
    question: (
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Close without saving?"
        description="What you typed has not been saved and will be lost."
        confirmLabel="Close without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    ),
  };
}

/**
 * Pinned to the bottom while there is something to save (the phone tab bar steps aside for it):
 * how much is unsaved, Discard, and Save.
 */
export function SettingsSaveBar({
  summary,
  isSaving,
  isBlocked = false,
  saveLabel = "Save changes",
  onDiscard,
  onSave,
}: {
  /** "3 fields changed". */
  summary: ReactNode;
  isSaving: boolean;
  /** Something is wrong and must be put right first; `summary` says so. */
  isBlocked?: boolean;
  saveLabel?: string;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  return (
    <div data-pm-save-bar="" className="sticky bottom-0 z-20 pb-3 pt-2" role="region" aria-label="Unsaved changes">
      <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-3 shadow-lg sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 text-sm font-semibold" role="status">
          {summary}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button type="button" variant="outline" disabled={isSaving} onClick={() => setIsAsking(true)}>
            Discard
          </Button>
          <Button type="button" disabled={isSaving || isBlocked} onClick={onSave}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isSaving ? "Saving…" : saveLabel}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Discard your changes?"
        description="Everything goes back to what is saved."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onDiscard}
      />
    </div>
  );
}
