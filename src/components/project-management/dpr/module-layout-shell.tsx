"use client";

/**
 * Daily Progress's frame: the shared `ModuleShell` sidebar (desktop) and bottom bar (phone), over
 * the register loaded once for the whole module.
 *
 * Every screen is project-scoped through `?project={mappingId}`, so each sidebar entry carries the
 * project on. The register is loaded here (`DprDataProvider`) rather than by each screen, so moving
 * between Dashboard, Projections, Record and the rest is instant instead of re-reading the BOQ,
 * every sheet and every projection each time.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Activity, ArrowLeft, LayoutDashboard } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { DPR_PERMISSION_RESOURCE, DPR_SCOPES } from "@/lib/project-management-dpr";
import { dprCalendar } from "@/lib/project-management-dpr-plan";
import { dprIsRecordingDay, dprScopeScheduleOf } from "@/lib/project-management-dpr-schedule";
import { DPR_SITE_PERMISSION_RESOURCE } from "@/lib/project-management-dpr-site";
import { DprDataProvider, useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { DprSiteDataProvider } from "@/components/project-management/dpr/use-dpr-site-data";
import { DPR_TABS, dprHref, todayIso, type DprTabKey } from "@/components/project-management/dpr/dpr-shell";
import {
  ModuleShell,
  type ModuleNavGroup,
  type ModuleNavItem,
  type ModuleNavTab,
} from "@/components/shared/module-shell";

/**
 * `site`: Site progress (`project-management-dpr-site.ts`) — shown to whoever holds its View, with
 * or without the rest of Daily Progress, so site staff see only their screens.
 */
const GROUPS: Array<{ id: string; label?: string; keys: DprTabKey[]; site?: boolean }> = [
  { id: "home", keys: ["dashboard"] },
  { id: "work", label: "Daily work", keys: ["record", "projections", "breakdown"] },
  { id: "review", label: "Review", keys: ["log", "reports"] },
  { id: "site", label: "Site progress", keys: ["siteEntry", "siteTargets", "siteReports"], site: true },
  { id: "setup", keys: ["settings"] },
];

function DprModuleFrame({
  mappingId,
  canView,
  canViewSite,
  isAuthLoading,
  children,
}: {
  mappingId: string;
  /** DPR › View: the main Daily Progress screens. */
  canView: boolean;
  /** Site Progress › View: the site screens. */
  canViewSite: boolean;
  isAuthLoading: boolean;
  children: ReactNode;
}) {
  // The shared register (the provider above), so these figures cost no read of their own.
  const { globalProjectId, projectName, boqItems, entries, settings } = useDprData(mappingId, canView || canViewSite);

  /**
   * Scopes this project progresses that owe a sheet today — today is one of their recording days
   * (Daily Progress › Settings: every working day, weekly, or chosen weekdays) — and have none.
   */
  const unrecordedToday = useMemo(() => {
    const today = todayIso();
    const calendar = dprCalendar(settings);
    return DPR_SCOPES.filter(
      (scope) =>
        boqItems.some((item) => item.scope === scope) &&
        dprIsRecordingDay(dprScopeScheduleOf(settings.recordingSchedule, scope), calendar, today) &&
        !entries.some((entry) => entry.date === today && entry.scope === scope),
    ).length;
  }, [boqItems, entries, settings]);

  const groups = useMemo<ModuleNavGroup[]>(
    () =>
      GROUPS.map((group) => ({
        id: group.id,
        label: group.label,
        items: group.keys.map((key): ModuleNavItem => {
          const tab = DPR_TABS.find((candidate) => candidate.key === key)!;
          return {
            id: tab.key,
            label: tab.navLabel ?? tab.label,
            href: dprHref(tab.path, mappingId),
            icon: tab.icon,
            tone: tab.tone,
            // Daily entry's prefix (`/dpr/site`) also covers Site targets and Review & push; the
            // shell lets the most specific match win, so each still lights up on its own.
            match: key === "dashboard" ? "exact" : "prefix",
            badge: key === "record" && unrecordedToday > 0 ? unrecordedToday : null,
            visible: group.site ? canViewSite : canView,
          };
        }),
      })),
    [mappingId, unrecordedToday, canView, canViewSite],
  );

  const tab = (key: DprTabKey, label: string, extra: Partial<ModuleNavTab> = {}): ModuleNavTab => {
    const source = DPR_TABS.find((candidate) => candidate.key === key)!;
    return { href: dprHref(source.path, mappingId), label, icon: source.icon, ...extra };
  };
  // Site staff without the rest of Daily Progress get their own two screens on the phone bar.
  const mobileTabs: ModuleNavTab[] = canView
    ? [
        tab("dashboard", "Home", { icon: LayoutDashboard, exact: true }),
        tab("projections", "Plan"),
        tab("record", "Record", {
          emphasized: true,
          ariaLabel: "Record today's progress",
          badge: unrecordedToday > 0 ? unrecordedToday : undefined,
        }),
        tab("log", "Log"),
      ]
    : [
        tab("siteEntry", "Today", { emphasized: true, exact: true, ariaLabel: "Enter today's site progress" }),
        tab("siteTargets", "Targets"),
        tab("siteReports", "Reports"),
      ];

  return (
    <ModuleShell
      title="Daily Progress"
      subtitle={projectName || "Project Management"}
      icon={Activity}
      groups={groups}
      mobileTabs={mobileTabs}
      gate={{
        loading: isAuthLoading,
        allowed: canView || canViewSite,
        deniedMessage: "You do not have permission to view daily progress.",
      }}
      footer={
        <Link
          href={dprHref("/project-management", mappingId)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Project Management
        </Link>
      }
    >
      {/* Site progress's own records, loaded once a site screen asks for them. */}
      <DprSiteDataProvider globalProjectId={globalProjectId}>{children}</DprSiteDataProvider>
    </ModuleShell>
  );
}

export default function DprModuleLayoutShell({ children }: { children: ReactNode }) {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading } = useAuthorization();
  const canView = !isLoading && can("View", DPR_PERMISSION_RESOURCE);
  const canViewSite = !isLoading && can("View", DPR_SITE_PERMISSION_RESOURCE);

  return (
    <DprDataProvider mappingId={mappingId} canRead={canView || canViewSite}>
      <DprModuleFrame mappingId={mappingId} canView={canView} canViewSite={canViewSite} isAuthLoading={isLoading}>
        {children}
      </DprModuleFrame>
    </DprDataProvider>
  );
}
