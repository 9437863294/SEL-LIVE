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
  Layers,
  LayoutDashboard,
  ListTree,
  MapPin,
  Plus,
  RadioTower,
  Settings as SettingsIcon,
  ShieldCheck,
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
import { useTowerProgress } from "./tower-progress-provider";

const under = (pathname: string, sub: string) => {
  const root = `${TOWER_PROGRESS_BASE_PATH}/${sub}`;
  return pathname === root || pathname.startsWith(`${root}/`);
};

export function TowerProgressModuleShell({ children }: { children: ReactNode }) {
  const { mappingId, project, permissions, updates, settings, isAuthLoading } = useTowerProgress();

  const pendingVerifications = useMemo(
    () => updates.filter((update) => update.verificationState === "Pending").length,
    [updates],
  );

  // The activity list is the project's own (refilled when its settings load), so it is read per
  // render with the settings as the dependency that changes when it does.
  const groups = useMemo<ModuleNavGroup[]>(() => {
    const href = (sub = "") => towerProgressHref(mappingId, sub);
    const activities = TOWER_ACTIVITY_LIST.map((definition) => ({
      id: `activity-${definition.key}`,
      label: definition.label,
      href: href(`activity/${definition.key}`),
    }));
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
            // A tower's own pages sit under /towers too; Add towers has its own entry.
            match: (pathname) => under(pathname, "towers") && !under(pathname, "towers/new"),
          },
          {
            id: "add",
            label: "Add towers",
            href: href("towers/new"),
            icon: Plus,
            tone: "emerald",
            visible: permissions.addTower,
          },
          {
            id: "activities",
            label: "Activities",
            href: activities[0]?.href ?? href("towers"),
            icon: Layers,
            tone: "violet",
            match: (pathname) => under(pathname, "activity"),
            children: activities,
            visible: activities.length > 0,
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
        items: [
          {
            id: "verify",
            label: "Verify",
            href: href("verify"),
            icon: ShieldCheck,
            tone: "teal",
            badge: pendingVerifications || null,
            visible: permissions.verifyProgress,
          },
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
    // `settings` is listed because the activity entries follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappingId, permissions, pendingVerifications, settings]);

  const mobileTabs = useMemo<ModuleNavTab[]>(() => {
    const tabs: ModuleNavTab[] = [
      { href: towerProgressHref(mappingId), label: "Home", icon: LayoutDashboard, exact: true },
      { href: towerProgressHref(mappingId, "towers"), label: "Towers", icon: ListTree },
    ];
    if (permissions.verifyProgress) {
      tabs.push({
        href: towerProgressHref(mappingId, "verify"),
        label: "Verify",
        icon: ShieldCheck,
        badge: pendingVerifications || undefined,
      });
    }
    if (permissions.viewReports) {
      tabs.push({ href: towerProgressHref(mappingId, "reports"), label: "Reports", icon: BarChart3 });
    }
    return tabs;
  }, [mappingId, permissions.verifyProgress, permissions.viewReports, pendingVerifications]);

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
          href={mappingId ? `/project-management/erection?project=${encodeURIComponent(mappingId)}` : "/project-management"}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Erection
        </Link>
      }
    >
      {children}
    </ModuleShell>
  );
}
