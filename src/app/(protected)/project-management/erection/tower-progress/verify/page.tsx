"use client";

/**
 * The old verification queue's address (§19). Verification was dropped (the user, 2026-12-04: the
 * Verify page "is not required"): progress counts as approved the moment it is recorded, and what
 * was still waiting is approved from the dashboard's notice. A bookmark or an old link to this page
 * lands on the dashboard.
 */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { towerProgressHref } from "@/lib/project-management-tower-progress";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";

export default function RetiredVerifyPage() {
  const { mappingId } = useTowerProgress();
  const router = useRouter();
  useEffect(() => {
    router.replace(towerProgressHref(mappingId));
  }, [router, mappingId]);
  return null;
}
