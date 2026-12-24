"use client";

import { useEffect } from "react";

/**
 * Asks before the tab is closed or reloaded while a form holds something not yet saved. Pass
 * `false` while saving and once saved, or the page's own redirect would be questioned.
 */
export function useUnsavedGuard(hasUnsaved: boolean): void {
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);
}
