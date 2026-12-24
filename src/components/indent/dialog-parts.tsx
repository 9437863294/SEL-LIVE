"use client";

/** What the Indent and RFQ dialogs share: the words for a failure, a warning, and where the focus goes. */

import { useState, type ReactNode } from "react";
import { AlertCircle, AlertTriangle, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** What went wrong, inside the dialog that is still open with what was typed. */
export function DialogFailure({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 whitespace-pre-line break-words">{children}</span>
    </p>
  );
}

/** What the dialog has to know before it can ask could not be read: why, and another try. */
export function DialogLoadFailure({
  isRetrying,
  onRetry,
  children,
}: {
  isRetrying: boolean;
  onRetry: () => void;
  children: ReactNode;
}) {
  const Icon = isRetrying ? Loader2 : RotateCcw;
  return (
    <>
      <DialogFailure>{children}</DialogFailure>
      <Button type="button" variant="outline" size="sm" disabled={isRetrying} onClick={onRetry}>
        <Icon className={cn("mr-2 h-4 w-4", isRetrying && "animate-spin")} aria-hidden="true" />
        Try again
      </Button>
    </>
  );
}

/** Something to look at before confirming. */
export function DialogWarning({ className, children }: { className?: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** What asked for the dialog. A choice in a menu is gone by the time the dialog closes; its button is not. */
function currentOpener(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  const menuButtonId = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return (menuButtonId && document.getElementById(menuButtonId)) || active;
}

/**
 * For a dialog that is open from the moment it is mounted, so has no trigger of its own: puts the
 * reader back on the button that asked for it. Give the result to `onCloseAutoFocus`.
 */
export function useReturnFocus(): (event: Event) => void {
  const [opener] = useState(currentOpener);
  return (event) => {
    if (!opener?.isConnected) return;
    event.preventDefault();
    opener.focus({ preventScroll: true });
  };
}
