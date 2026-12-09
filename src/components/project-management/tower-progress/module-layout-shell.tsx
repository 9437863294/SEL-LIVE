"use client";

/**
 * Tower Progress's frame: the shared `ModuleShell` sidebar (desktop) and bottom bar (phone), the way
 * Daily Progress and the other sidebar modules work, replacing the row of pill buttons the screens
 * used to carry (the user, 2026-12-01: "keep this sidebar system").
 *
 * Every screen is project-scoped through `?project={mappingId}`, so each entry carries the project
 * on. The workspace (towers, updates, settings) is loaded once by `TowerProgressProvider` above this
 * frame, so the badges here cost no read of their own, and the per-activity entries follow the
 * project's own activity list (Settings › Activities).
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  Cable,
  LayoutDashboard,
  ListTree,
  MapPin,
  RadioTower,
  Settings as SettingsIcon,
} from "lucide-react";
import {
  TOWER_ACTIVITY_LIST,
  TOWER_PROGRESS_BASE_PATH,
  towerProgressHref,
} from "@/lib/project-management-tower-progress";
import {
  ModuleShell,
  type ModuleNavGroup,
  type ModuleNavTab,
} from "@/components/shared/module-shell";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useTowerProgress } from "./tower-progress-provider";

const under = (pathname: string, sub: string) => {
  const root = `${TOWER_PROGRESS_BASE_PATH}/${sub}`;
  return pathname === root || pathname.startsWith(`${root}/`);
};

/**
 * Where "back" goes from Tower Progress — the sidebar link and the dashboard arrow share it.
 *
 * Tower Progress sits inside Erection, but it answers to its own permission — so somebody
 * granted only Tower Progress reaches it from the Project Management landing screen instead,
 * and the Erection hub would refuse them. The arrow follows whichever door they came through.
 */
export function useTowerProgressBack(): { href: string; label: string } {
  const { mappingId } = useTowerProgress();
  const { can } = useAuthorization();
  const canOpenErection = (() => {
    try {
      return can("View", "Project Management.Erection");
    } catch {
      return false;
    }
  })();
  const backHref = !mappingId
    ? "/project-management"
    : canOpenErection
      ? `/project-management/erection?project=${encodeURIComponent(mappingId)}`
      : `/project-management?project=${encodeURIComponent(mappingId)}`;
  return {
    href: backHref,
    label: canOpenErection ? "Back to Erection" : "Back to Project Management",
  };
}

export function TowerProgressModuleShell({ children }: { children: ReactNode }) {
  const { mappingId, project, permissions, settings, isAuthLoading } = useTowerProgress();
  const { href: backHref, label: backLabel } = useTowerProgressBack();

  // The activity list is the project's own (refilled when its settings load) and decides whether
  // Stringing shows, so the settings are a dependency.
  const groups = useMemo<ModuleNavGroup[]>(() => {
    const href = (sub = "") => towerProgressHref(mappingId, sub);
    return [
      {
        id: "home",
        items: [{ id: "dashboard", label: "Dashboard", href: href(), icon: LayoutDashboard, tone: "orange" }],
      },
      {
        id: "towers",
        label: "Towers",
        items: [
          {
            id: "register",
            label: "Tower register",
            href: href("towers"),
            icon: ListTree,
            tone: "amber",
            // A tower's own pages, Add towers and the activity pages sit under it: "Add towers" and
            // "Activities" are no longer sidebar entries (the user, 2026-12-04) — the register's Add
            // towers button and the dashboard's activity cards open them.
            match: (pathname) => under(pathname, "towers") || under(pathname, "activity"),
          },
          {
            // Stretches "Loc 1 → Loc 12" for the activities counted per span (the user, 2026-12-02).
            id: "stringing",
            label: "Stringing",
            href: href("stringing"),
            icon: Cable,
            tone: "sky",
            match: (pathname) => under(pathname, "stringing"),
            visible: TOWER_ACTIVITY_LIST.some((definition) => definition.measure === "span"),
          },
        ],
      },
      {
        id: "review",
        label: "Review",
        // "Verify" is gone: verification was dropped (the user, 2026-12-04).
        items: [
          {
            id: "map",
            label: "Map",
            href: href("reports/map"),
            icon: MapPin,
            tone: "sky",
            visible: permissions.viewReports,
          },
          {
            id: "reports",
            label: "Reports",
            href: href("reports"),
            icon: BarChart3,
            tone: "indigo",
            // The map has its own entry; every other report lights up Reports.
            match: (pathname) => under(pathname, "reports") && !under(pathname, "reports/map"),
            visible: permissions.viewReports,
          },
        ],
      },
      {
        id: "setup",
        items: [
          {
            id: "settings",
            label: "Settings",
            href: href("settings"),
            icon: SettingsIcon,
            tone: "slate",
            visible: permissions.viewSettings,
          },
        ],
      },
    ];
    // `settings` is listed because Stringing follows the activity list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappingId, permissions, settings]);

  const mobileTabs = useMemo<ModuleNavTab[]>(() => {
    const tabs: ModuleNavTab[] = [
      { href: towerProgressHref(mappingId), label: "Home", icon: LayoutDashboard, exact: true },
      { href: towerProgressHref(mappingId, "towers"), label: "Towers", icon: ListTree },
    ];
    if (permissions.viewReports) {
      tabs.push({ href: towerProgressHref(mappingId, "reports"), label: "Reports", icon: BarChart3 });
    }
    return tabs;
  }, [mappingId, permissions.viewReports]);

  return (
    <ModuleShell
      title="Tower Progress"
      subtitle={project?.projectName || "Erection"}
      icon={RadioTower}
      groups={groups}
      mobileTabs={mobileTabs}
      gate={{
        loading: isAuthLoading,
        allowed: permissions.view,
        deniedMessage: "You do not have permission to view Tower Progress.",
      }}
      footer={
        <Link
          href={backHref}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {backLabel}
        </Link>
      }
    >
      {children}
    </ModuleShell>
  );
}
