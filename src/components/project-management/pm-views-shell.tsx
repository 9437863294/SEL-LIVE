"use client";

/**
 * The sub-modules' sidebar for a Project Management screen that has views instead of pages: the
 * Master Drawing List, Drawing and Documents. Each view is an entry, as a page is on the other
 * sidebars, and the phone gets the same header card and bottom bar.
 *
 * The views are switched in place (`onView`): what was read stays, and so does anything typed.
 * `viewHref` is the address that opens one, for a link or a new tab.
 *
 * A path that uses this belongs in `OWN_SHELL_ROOTS` in `bottom-nav.tsx`, or a phone gets two bars.
 */

import { useContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { PmInModuleShell, PmShell } from "@/components/project-management/pm-shell";
import {
  ModuleShell,
  type ModuleNavGroup,
  type ModuleNavTab,
  type ModuleNavTone,
} from "@/components/shared/module-shell";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";

const BASE = "/project-management";

export interface PmShellView {
  value: string;
  label: string;
  /** Its name in the phone's bar, where the label would be cut. */
  shortLabel?: string;
  icon: LucideIcon;
  /** Left out until it is known: a 0 would say there is nothing. */
  count?: number;
}

export interface PmShellLink {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Whether the person may open it. */
  visible: boolean;
}

export function PmViewsShell({
  title,
  icon,
  tone,
  views,
  activeView,
  viewHref,
  onView,
  related = [],
  children,
}: {
  title: string;
  icon: LucideIcon;
  tone: ModuleNavTone;
  /** Empty while there is no project to show, or no right to see it. */
  views: readonly PmShellView[];
  activeView?: string;
  viewHref: (value: string) => string;
  onView?: (value: string) => void;
  related?: readonly PmShellLink[];
  children: ReactNode;
}) {
  const scope = useContext(PmProjectScopeContext);
  const pathname = usePathname() ?? "";
  const mappingId = scope?.mappingId ?? "";

  const items = views.map((view) => ({
    id: `view-${view.value}`,
    label: view.label,
    shortLabel: view.shortLabel,
    href: viewHref(view.value),
    icon: view.icon,
    tone,
    badge: view.count ?? null,
    // All on one path, so the path cannot say which of them is open.
    match: (current: string) => current === pathname && view.value === activeView,
    onSelect: onView ? () => onView(view.value) : undefined,
  }));
  const groups: ModuleNavGroup[] = [
    { id: "views", items },
    {
      id: "related",
      label: "Related",
      items: related.map((link) => ({ ...link, id: `related-${link.href}`, tone: "slate" })),
    },
  ];
  const tabs = items.map(
    (item): ModuleNavTab => ({
      href: item.href,
      label: item.shortLabel ?? item.label,
      ariaLabel: item.label,
      icon: item.icon,
      match: item.match,
      onSelect: item.onSelect,
    }),
  );

  return (
    <div data-pm-shell="">
      <ModuleShell
        title={title}
        subtitle={scope?.projectName || "Project Management"}
        icon={icon}
        groups={groups}
        mobileTabs={tabs.length ? tabs : undefined}
        footer={
          <Link
            href={mappingId ? `${BASE}?project=${encodeURIComponent(mappingId)}` : BASE}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Project Management
          </Link>
        }
      >
        <PmInModuleShell>
          <PmShell>{children}</PmShell>
        </PmInModuleShell>
      </ModuleShell>
    </div>
  );
}
