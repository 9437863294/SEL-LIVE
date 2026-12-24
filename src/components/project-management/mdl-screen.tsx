"use client";

/**
 * The frame of the three drawing screens: Master Drawing List, Drawing and Documents. The sidebar
 * has the open screen's own views and the way to the other two, the title band names the view, and
 * the skeletons have the shape of what is loading.
 */

import { useContext, type ReactNode } from "react";
import { FileStack, FolderOpen, PenTool, type LucideIcon } from "lucide-react";
import { PmContent } from "@/components/project-management/pm-shell";
import { PmViewsShell } from "@/components/project-management/pm-views-shell";
import type { ModuleNavTone } from "@/components/shared/module-shell";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { useAuthorization } from "@/hooks/useAuthorization";
import { MDL_PERMISSION_RESOURCE } from "@/lib/mdl";
import { DOCUMENT_PERMISSION_RESOURCE } from "@/lib/project-management-documents";

export const DRAWING_PERMISSION_RESOURCE = "Project Management.Drawing";

const BASE = "/project-management";

const SCREENS = {
  mdl: {
    label: "Master Drawing List",
    /** As the hub's tile calls it. */
    crumb: "Design & Engineering",
    path: `${BASE}/mdl`,
    param: "view",
    icon: FileStack,
    tone: "violet",
    resource: MDL_PERMISSION_RESOURCE,
  },
  drawing: {
    label: "Drawing",
    crumb: "Drawing",
    path: `${BASE}/drawing`,
    param: "view",
    icon: PenTool,
    tone: "sky",
    resource: DRAWING_PERMISSION_RESOURCE,
    parent: { label: "Supply", path: `${BASE}/supply` },
  },
  documents: {
    label: "Documents",
    crumb: "Documents",
    path: `${BASE}/documents`,
    param: "category",
    icon: FolderOpen,
    tone: "cyan",
    resource: DOCUMENT_PERMISSION_RESOURCE,
  },
} satisfies Record<
  string,
  {
    label: string;
    crumb: string;
    path: string;
    /** What the address calls the open view. The first view is left out of it. */
    param: string;
    icon: LucideIcon;
    /** The colour of its sidebar's icons. */
    tone: ModuleNavTone;
    resource: string;
    /** The hub it is opened from, when that is not the project's. */
    parent?: { label: string; path: string };
  }
>;

export type DrawingScreenKey = keyof typeof SCREENS;

export interface ScreenView {
  value: string;
  label: string;
  /** Its name in the phone's bar, where the label would be cut. */
  shortLabel?: string;
  icon: LucideIcon;
  /** Left out until it is known: a 0 would say there is nothing. */
  count?: number;
}

export function DrawingScreen({
  screen,
  mappingId,
  title,
  icon,
  actions,
  views = [],
  activeView,
  onView,
  children,
}: {
  screen: DrawingScreenKey;
  /** `?project=`; "" when no project is open. */
  mappingId: string;
  /** The view on screen. */
  title: string;
  icon: LucideIcon;
  actions?: ReactNode;
  views?: ScreenView[];
  activeView?: string;
  onView?: (value: string) => void;
  children: ReactNode;
}) {
  const { can } = useAuthorization();
  const projectName = useContext(PmProjectScopeContext)?.projectName ?? "";
  const withProject = (path: string) => (mappingId ? `${path}?project=${encodeURIComponent(mappingId)}` : path);

  const here = SCREENS[screen];
  const parent = "parent" in here ? here.parent : null;
  const others = (Object.keys(SCREENS) as DrawingScreenKey[]).filter((key) => key !== screen);

  const viewHref = (value: string) => {
    if (value === views[0]?.value) return withProject(here.path);
    const query = new URLSearchParams(mappingId ? { project: mappingId } : {});
    query.set(here.param, value);
    return `${here.path}?${query.toString()}`;
  };

  return (
    <PmViewsShell
      title={here.label}
      icon={here.icon}
      tone={here.tone}
      views={views}
      activeView={activeView}
      viewHref={viewHref}
      onView={onView}
      related={others.map((key) => ({
        href: withProject(SCREENS[key].path),
        label: SCREENS[key].label,
        icon: SCREENS[key].icon,
        visible: can("View", SCREENS[key].resource),
      }))}
    >
      <PageHeader
        sticky
        title={title}
        icon={icon}
        breadcrumbs={[
          { label: projectName || "Project Management", href: withProject(BASE) },
          ...(parent ? [{ label: parent.label, href: withProject(parent.path) }] : []),
          { label: here.crumb },
        ]}
        backHref={withProject(parent?.path ?? BASE)}
        backLabel={`Back to ${parent?.label ?? "Project Management"}`}
        actions={actions}
      />
      {/* A gap, not margins: some views start with a line only a screen reader hears. */}
      <PmContent className="flex flex-col gap-4">{children}</PmContent>
    </PmViewsShell>
  );
}

const CARD = "rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5";

/** A list on its way: its filters, then its rows. */
export function ListSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className={`${CARD} space-y-3`}>
      <span className="sr-only">{label}</span>
      <div className="flex gap-2">
        <Skeleton className="h-10 flex-1 sm:max-w-xs" />
        <Skeleton className="h-10 w-24 sm:w-36" />
        <Skeleton className="hidden h-10 w-36 md:block" />
        <Skeleton className="hidden h-10 w-36 lg:block" />
      </div>
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  );
}

/** The report on its way: two strips of figures, what needs attention, then charts. */
export function ReportSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-20 w-full rounded-2xl" />
      <Skeleton className="h-52 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Skeleton className="h-80 w-full rounded-2xl xl:col-span-2" />
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    </div>
  );
}

/** A calendar or a chart on its way. */
export function PlanSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className={`${CARD} space-y-4`}>
      <span className="sr-only">{label}</span>
      <div className="flex justify-between gap-2">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-9 w-28" />
      </div>
      <Skeleton className="h-[26rem] w-full" />
    </div>
  );
}
