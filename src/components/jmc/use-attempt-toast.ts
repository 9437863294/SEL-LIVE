"use client";

/**
 * Messages of a form that can be sent more than once: what went wrong the last time leaves the screen
 * when the next attempt starts, so "not raised" never stands beside "raised".
 */

import { useCallback, useRef } from "react";
import { useToast } from "@/hooks/use-toast";

export function useAttemptToast() {
  const { toast } = useToast();
  const failure = useRef<{ dismiss: () => void } | null>(null);

  const startAttempt = useCallback(() => {
    failure.current?.dismiss();
    failure.current = null;
  }, []);
  const fail = useCallback(
    (title: string, description: string) => {
      failure.current = toast({ title, description, variant: "destructive" });
    },
    [toast],
  );

  return { toast, startAttempt, fail };
}
