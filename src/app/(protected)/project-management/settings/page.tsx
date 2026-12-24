"use client";

/**
 * Project Management Settings hub. This file works out which settings pages the person may open; the
 * cards themselves are `PmSettingsHubView`.
 */

import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { PmAccessDenied } from "@/components/project-management/pm-page-states";
import { PM_SETTINGS_SECTIONS, PmSettingsHubView } from "@/components/project-management/settings-hub-view";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";

const SETTINGS_PERMISSION = "Project Management.Settings";
const MODULE_NAME = "Project Management";

export default function ProjectManagementSettingsPage() {
  const { can, isLoading } = useAuthorization();
  const back = useBackNavigation("/project-management", { fallbackLabel: "Back to Project Management" });

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Settings"
        icon={Settings2}
        breadcrumbs={[{ label: "Project Management", href: "/project-management" }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {body}
    </main>
  );

  if (isLoading) {
    return page(
      <div
        role="status"
        aria-label="Loading settings"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        {PM_SETTINGS_SECTIONS.map(({ key }) => (
          <Skeleton key={key} className="h-28 rounded-2xl" />
        ))}
      </div>,
    );
  }

  // Each card answers to the permission its own page checks, and the hub opens for anybody who may
  // use at least one of them — a Clients administrator without Settings View can still get in.
  const canViewSettings = can("View", SETTINGS_PERMISSION);
  const sectionAllowed: Record<string, boolean> = {
    projects: can("View", `${MODULE_NAME}.Project Mappings`),
    clients: can("View", `${MODULE_NAME}.Clients`),
    general: canViewSettings,
    checks: canViewSettings,
    boq: canViewSettings,
    "field-control": canViewSettings || can("Manage Field Control", SETTINGS_PERMISSION),
    access: can("View", `${MODULE_NAME}.Access`) || can("Manage", `${MODULE_NAME}.Access`),
  };
  const sections = PM_SETTINGS_SECTIONS.filter((section) => sectionAllowed[section.key] ?? canViewSettings);

  return page(
    sections.length === 0 ? (
      <PmAccessDenied what="open the Project Management settings" />
    ) : (
      <PmSettingsHubView sections={sections} />
    ),
  );
}
