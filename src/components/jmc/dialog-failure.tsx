"use client";

import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";

/**
 * What went wrong, held between a dialog's scrolling part and its buttons. Inside the part that
 * scrolls it can be out of sight, and then the button seems to have done nothing.
 *
 * A direct child of a `PM_DIALOG` dialog: phones give those their side margins.
 */
export function DialogFailure({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800 max-sm:!mb-3.5 sm:shrink-0"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
