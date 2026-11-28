"use client";

/**
 * Site progress › Review & push — removed on 2026-11-27 (the user: "remove [this page]"). Site
 * progress is the site's own now: nothing it records goes onto the DPR sheets.
 *
 * Kept as a signpost so an old link or bookmark lands on Site entries instead of a 404. The folder
 * can be deleted after the next dev-server restart (deleting a route under the running server
 * breaks every page until then), along with `components/project-management/dpr/site-review-view.tsx`.
 */

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SITE_PATHS } from "@/components/project-management/dpr/site-shared";
import { DprLoadingState, dprHref } from "@/components/project-management/dpr/dpr-shell";

export default function SiteReviewRemovedPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";

  useEffect(() => {
    router.replace(dprHref(DPR_SITE_PATHS.entry, mappingId));
  }, [router, mappingId]);

  return <DprLoadingState blocks={1} />;
}
