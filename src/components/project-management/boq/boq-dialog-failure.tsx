import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";

/** Why a BOQ dialog could not save, between its fields and its buttons. */
export function BoqDialogFailure({ children }: { children: ReactNode }) {
  return (
    // On a phone the buttons follow without a gap of their own.
    <div className="max-sm:pb-3">
      <div
        role="alert"
        className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
      >
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{children}</span>
      </div>
    </div>
  );
}
