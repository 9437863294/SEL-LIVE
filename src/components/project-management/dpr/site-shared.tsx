"use client";

/**
 * Shared parts of the Site progress screens (`project-management-dpr-site.ts`): who may do what,
 * where each screen lives, how a site entry's status reads, and how a breakdown line is named.
 */

import { useAuthorization } from "@/hooks/useAuthorization";
import { DPR_PERMISSION_RESOURCE, type DprBoqLike } from "@/lib/project-management-dpr";
import {
  DPR_SITE_BASE_PATH,
  DPR_SITE_PERMISSION_RESOURCE,
  dprSiteNodeLabel,
  type DprSiteStatus,
  type DprSiteTreeNode,
} from "@/lib/project-management-dpr-site";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";

export const DPR_SITE_PATHS = {
  entry: DPR_SITE_BASE_PATH,
  targets: `${DPR_SITE_BASE_PATH}/targets`,
  review: `${DPR_SITE_BASE_PATH}/review`,
} as const;

export interface DprSitePermissions {
  isLoading: boolean;
  /** Site progress › View: open the site screens. */
  canView: boolean;
  /** Site progress › Record: enter and submit a day's site progress (site staff). */
  canRecord: boolean;
  /** Site progress › Break Down: split a month's targets into sub-items (planners, site leads). */
  canBreakDown: boolean;
  /** Site progress › Review: approve, return and push (Head Office). */
  canReview: boolean;
  /** Site progress › Reopen: send a pushed entry back to the site. */
  canReopen: boolean;
  /** DPR › View: the main Daily Progress screens. */
  canViewMain: boolean;
}

export function useDprSitePermissions(): DprSitePermissions {
  const { can, isLoading } = useAuthorization();
  const allowed = (action: string, resource = DPR_SITE_PERMISSION_RESOURCE) => !isLoading && can(action, resource);
  return {
    isLoading,
    canView: allowed("View"),
    canRecord: allowed("Record"),
    canBreakDown: allowed("Break Down"),
    canReview: allowed("Review"),
    canReopen: allowed("Reopen"),
    canViewMain: allowed("View", DPR_PERMISSION_RESOURCE),
  };
}

export const DPR_SITE_STATUS_TONE: Record<DprSiteStatus, StatusTone> = {
  Draft: "neutral",
  Submitted: "info",
  Approved: "progress",
  Returned: "warning",
  Pushed: "success",
};

/** How each status reads to the people who act on it. */
export const DPR_SITE_STATUS_TEXT: Record<DprSiteStatus, string> = {
  Draft: "Draft",
  Submitted: "Waiting for HO",
  Approved: "Approved by HO",
  Returned: "Returned to site",
  Pushed: "Pushed to DPR",
};

/** A site entry's status. A badge is a div: never put it inside a <p>. */
export function DprSiteStatusBadge({ status, className }: { status: DprSiteStatus; className?: string }) {
  return (
    <StatusBadge status={status} tone={DPR_SITE_STATUS_TONE[status]} className={className}>
      {DPR_SITE_STATUS_TEXT[status]}
    </StatusBadge>
  );
}

/** "2.2 › 1.2 Leg A" for a sub-item, "2.2" for the item itself. */
export const siteLeafLabel = (
  item: Pick<DprBoqLike, "boqSlNo" | "erpSlNo">,
  node: Pick<DprSiteTreeNode, "slNo" | "description"> | null,
): string => {
  const itemLabel = item.boqSlNo || item.erpSlNo || "BOQ item";
  return node ? `${itemLabel} › ${dprSiteNodeLabel(node)}` : itemLabel;
};
