"use client";

/**
 * The Project Management page shell.
 *
 * Structure taken from the PO Register mockup: a full-height sidebar flush to the left, a
 * breadcrumb topbar, a numbered document chain, then the content. Rendered in the application's
 * own theme rather than the mockup's — Inter, the violet primary and the cool background stay, so
 * these screens do not read as a different product from Settings or HR next door.
 *
 * Where the mockup is deliberately monochrome, this keeps the module's per-view colours: each view
 * and each document stage carries its own accent, because on a screen whose whole job is telling
 * seven near-identical gates apart, colour is doing work rather than decorating.
 *
 * Three structural differences from the mockup, all forced by the app it lives in:
 *
 *  1. The sidebar starts below the app's header (h-14 on mobile, h-16 from `md`) while it is on
 *     screen, not at the viewport top — the mockup had no application chrome above it.
 *  2. The topbar is sticky rather than static, so the breadcrumb and the primary action stay
 *     reachable while a long register scrolls.
 *  3. Counts on the document chain are optional. A page that has not loaded a gate's register
 *     cannot know its count, and a confident "0" that means "not loaded" is worse than no number.
 */

import { createContext, useContext, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Inbox, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataList, type ListColumn } from "@/components/shared/data-list";
import {
  SectionsSheet,
  type SectionsSheetEntry,
  type SectionsSheetGroup,
} from "@/components/project-management/sidebar-tabs-list";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ModuleTile, ModuleTileGrid } from "@/components/shared/module-tile";
import { InfoTip } from "@/components/shared/info-tip";
import { useSidebarDefault } from "@/components/theme/use-sidebar-default";
import { cn } from "@/lib/utils";

/* ── Shared metrics ─────────────────────────────────────────────────────────────────────────── */

/**
 * Where the sidebar and the topbar stick: beneath `--app-header-offset`, the application header's
 * currently visible height, so both reach the viewport top once a non-sticky header has scrolled
 * away. The fallbacks are the header's heights (h-14 on mobile, h-16 from `md`), for while the
 * variable is unset.
 */
const BELOW_APP_HEADER = "top-[var(--app-header-offset,3.5rem)] md:top-[var(--app-header-offset,4rem)]";
const SIDEBAR_HEIGHT =
  "h-[calc(100dvh-var(--app-header-offset,3.5rem))] md:h-[calc(100dvh-var(--app-header-offset,4rem))]";

/**
 * Table density for every register in the module.
 *
 * Set here rather than in `components/ui/table.tsx`, which every table in the application shares.
 * `[&_td]` beats a cell's own `py-*`, so cells must not set vertical padding themselves — set a
 * `pl-*` on an inner element if a cell needs indenting.
 *
 * The case, tracking and colour are spelled out because `PmDataList` renders through the shared
 * `DataList`, whose header cells are uppercase slate small-caps; these keep a PM register reading
 * the same whether it is a plain `<Table>` or a responsive list.
 */
/**
 * Deterministic accents by position.
 *
 * A screen's views are a fixed list, so each one is given its colour by hand. A workflow's stages
 * are not — they are configured, and a project may have three or nine — so they take their accent
 * from position instead. Cycling keeps neighbours distinct, which is the only thing the colour has
 * to achieve here.
 */
export const PM_ACCENTS = [
  { color: "text-emerald-600", bg: "bg-emerald-100", border: "border-emerald-500" },
  { color: "text-sky-600", bg: "bg-sky-100", border: "border-sky-500" },
  { color: "text-violet-600", bg: "bg-violet-100", border: "border-violet-500" },
  { color: "text-amber-600", bg: "bg-amber-100", border: "border-amber-500" },
  { color: "text-rose-600", bg: "bg-rose-100", border: "border-rose-500" },
  { color: "text-cyan-600", bg: "bg-cyan-100", border: "border-cyan-500" },
  { color: "text-orange-600", bg: "bg-orange-100", border: "border-orange-500" },
] as const;

export const pmAccent = (index: number) => PM_ACCENTS[index % PM_ACCENTS.length]!;

/* ── Sidebar ────────────────────────────────────────────────────────────────────────────────── */

export type PmSidebarView = {
  value: string;
  label: string;
  icon: LucideIcon;
  /** Per-view accent, e.g. `"text-emerald-600"` / `"bg-emerald-100"`. */
  color: string;
  bg: string;
  count?: number;
};

export type PmSidebarLink = {
  href: string;
  label: string;
  icon: LucideIcon;
  color: string;
  bg: string;
  count?: number;
  active?: boolean;
  /** Dimmed and unclickable rather than hidden, so the list keeps one shape across users. */
  disabled?: boolean;
};

export type PmSidebarGroup =
  | { label: string; views: PmSidebarView[] }
  | { label: string; links: PmSidebarLink[] };

function PmSidebarRail({
  title,
  subtitle,
  icon: ModuleIcon,
  gradient,
  groups,
  footerLinks,
  activeValue,
  onChange,
  mobileSections = true,
}: {
  title: string;
  /** The project, under the screen name — the mockup's second line on the module mark. */
  subtitle?: string;
  icon: LucideIcon;
  gradient: string;
  groups: PmSidebarGroup[];
  /**
   * Pinned above the Collapse control rather than listed with the views.
   *
   * For destinations that are neither a view of this screen nor reachable from the topbar —
   * Settings being the case that matters. A screen's own siblings do not belong here: the back
   * button and the breadcrumb already go to the parent, the primary action already goes to the
   * "new" form, and the screen you are on does not need a link to itself.
   */
  footerLinks?: PmSidebarLink[];
  activeValue?: string;
  onChange?: (value: string) => void;
  /**
   * Below `lg`, where the sidebar is hidden, a "Sections" pill opens this same list as a pop-up of
   * tiles. Turn it off where the module's bottom bar already lists these pages under "More", so a
   * phone is not offered the same list twice.
   */
  mobileSections?: boolean;
}) {
  const [isExpanded, setIsExpanded] = useSidebarDefault(true);

  const rowClass = (isActive: boolean, expanded: boolean, disabled = false) =>
    cn(
      "group relative flex w-full items-center rounded-md transition-colors duration-150",
      expanded ? "gap-2.5 px-2.5 py-2" : "justify-center p-1.5",
      disabled
        ? "cursor-not-allowed opacity-40"
        : isActive
          ? cn("cursor-pointer bg-gradient-to-r text-white shadow-sm", gradient)
          : "cursor-pointer text-muted-foreground hover:bg-muted/60 hover:text-foreground",
    );

  const rowInner = (
    entry: { label: string; icon: LucideIcon; color: string; bg: string; count?: number },
    isActive: boolean,
    expanded: boolean,
  ) => (
    <>
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-transform duration-150",
          isActive ? "bg-white/20" : cn(entry.bg, "group-hover:scale-105"),
        )}
      >
        <entry.icon className={cn("h-3.5 w-3.5", isActive ? "text-white" : entry.color)} />
      </span>

      {expanded && <span className="flex-1 truncate text-left text-sm font-medium">{entry.label}</span>}

      {entry.count !== undefined &&
        (expanded ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
              isActive ? "bg-white/20 text-white" : "bg-muted text-muted-foreground",
            )}
          >
            {entry.count}
          </span>
        ) : entry.count > 0 ? (
          // No room for a number on a rail, so a live count becomes a dot. A zero shows nothing —
          // a marker that means "nothing here" is just noise.
          <span
            aria-hidden
            className={cn(
              "absolute right-1 top-1 h-1.5 w-1.5 rounded-full",
              isActive ? "bg-white" : "bg-primary",
            )}
          />
        ) : null)}
    </>
  );

  const viewRow = (view: PmSidebarView, expanded: boolean) => {
    const isActive = view.value === activeValue;
    return (
      <button
        key={view.value}
        type="button"
        aria-current={isActive ? "page" : undefined}
        onClick={() => onChange?.(view.value)}
        className={rowClass(isActive, expanded)}
      >
        {rowInner(view, isActive, expanded)}
      </button>
    );
  };

  const linkRow = (link: PmSidebarLink, expanded: boolean) => {
    if (link.disabled) {
      return (
        <span
          key={link.href}
          aria-disabled
          title={`${link.label} — you do not have permission to open this`}
          className={rowClass(false, expanded, true)}
        >
          {rowInner(link, false, expanded)}
        </span>
      );
    }
    return (
      <Link
        key={link.href}
        href={link.href}
        aria-current={link.active ? "page" : undefined}
        className={rowClass(Boolean(link.active), expanded)}
      >
        {rowInner(link, Boolean(link.active), expanded)}
      </Link>
    );
  };

  const groupBody = (expanded: boolean) =>
    groups.map((group, index) => (
      <div key={group.label} className={index ? "mt-3" : undefined}>
        {expanded ? (
          <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/60">
            {group.label}
          </p>
        ) : index ? (
          <div aria-hidden className="mx-1 mb-1.5 h-px bg-border" />
        ) : null}
        <div className="space-y-0.5">
          {"views" in group
            ? group.views.map((view) => viewRow(view, expanded))
            : group.links.map((link) => linkRow(link, expanded))}
        </div>
      </div>
    ));

  const moduleMark = (expanded: boolean) => (
    <div className={cn("flex items-center gap-2.5", !expanded && "justify-center")}>
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm",
          gradient,
        )}
      >
        <ModuleIcon className="h-4 w-4" />
      </span>
      {expanded && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold leading-tight">{title}</span>
          {subtitle && (
            <span className="block truncate text-[11px] text-muted-foreground">{subtitle}</span>
          )}
        </span>
      )}
    </div>
  );

  // The same list for the phone's pop-up: each group under its own heading, the pinned footer
  // links last.
  const linkEntry = (link: PmSidebarLink): SectionsSheetEntry => ({
    key: link.href,
    label: link.label,
    icon: link.icon,
    color: link.color,
    bg: link.bg,
    count: link.count,
    active: link.active,
    href: link.href,
    disabled: link.disabled,
  });
  const phoneGroups: SectionsSheetGroup[] = [
    ...groups.map((group) => ({
      label: group.label,
      entries:
        "views" in group
          ? group.views.map((view) => ({
              key: view.value,
              label: view.label,
              icon: view.icon,
              color: view.color,
              bg: view.bg,
              count: view.count,
              active: view.value === activeValue,
              onSelect: () => onChange?.(view.value),
            }))
          : group.links.map(linkEntry),
    })),
    ...(footerLinks?.length ? [{ label: "Related", entries: footerLinks.map(linkEntry) }] : []),
  ];

  return (
    <>
      {/* Phones — a "Sections" pill opening the same list as a pop-up of tiles. */}
      {mobileSections && phoneGroups.some((group) => group.entries.length > 0) && (
        <div className="border-b bg-card px-4 py-2 lg:hidden">
          <SectionsSheet title={title} description={subtitle} icon={ModuleIcon} groups={phoneGroups} />
        </div>
      )}

      {/* Desktop — flush to the left edge, full height, collapsing to an icon rail. */}
      <aside
        className={cn(
          "hidden shrink-0 flex-col border-r bg-card transition-[width] duration-200 lg:sticky lg:flex",
          BELOW_APP_HEADER,
          SIDEBAR_HEIGHT,
          isExpanded ? "w-[232px]" : "w-[60px]",
        )}
      >
        <div className={cn("shrink-0 border-b px-3 py-3", !isExpanded && "px-2")}>
          {moduleMark(isExpanded)}
        </div>

        <TooltipProvider delayDuration={0}>
          <nav className={cn("flex-1 overflow-y-auto py-3", isExpanded ? "px-2.5" : "px-2")}>
            {isExpanded ? (
              groupBody(true)
            ) : (
              <div className="space-y-0.5">
                {groups.map((group, index) => (
                  <div key={group.label} className={index ? "mt-3" : undefined}>
                    {index ? <div aria-hidden className="mx-1 mb-1.5 h-px bg-border" /> : null}
                    <div className="space-y-0.5">
                      {("views" in group ? group.views : group.links).map((entry) => {
                        const key = "value" in entry ? entry.value : entry.href;
                        const node =
                          "value" in entry ? viewRow(entry, false) : linkRow(entry, false);
                        return (
                          <Tooltip key={key}>
                            <TooltipTrigger asChild>{node}</TooltipTrigger>
                            <TooltipContent side="right" className="text-xs font-medium">
                              {entry.label}
                              {entry.count !== undefined && ` · ${entry.count}`}
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </nav>
        </TooltipProvider>

        <div className="shrink-0 border-t p-2">
          {footerLinks?.length ? (
            <TooltipProvider delayDuration={0}>
              <div className="mb-1 space-y-0.5">
                {footerLinks.map((link) =>
                  isExpanded ? (
                    linkRow(link, true)
                  ) : (
                    <Tooltip key={link.href}>
                      <TooltipTrigger asChild>{linkRow(link, false)}</TooltipTrigger>
                      <TooltipContent side="right" className="text-xs font-medium">
                        {link.label}
                      </TooltipContent>
                    </Tooltip>
                  ),
                )}
              </div>
            </TooltipProvider>
          ) : null}
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-label={isExpanded ? "Collapse sidebar" : "Expand sidebar"}
            aria-expanded={isExpanded}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
              !isExpanded && "justify-center",
            )}
          >
            {isExpanded ? (
              <>
                <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Collapse</span>
              </>
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </aside>
    </>
  );
}

type PmSidebarProps = Parameters<typeof PmSidebarRail>[0];

/**
 * A screen's views (or sibling links), as the side rail — or, inside a module sidebar, as one row
 * of chips at the top of the page body.
 *
 * Inside a module (Project Management's own sidebar, MVAC's, Subcontractors') a second rail beside
 * the module's would be two sets of navigation for one screen. Dropping the rail lost the views
 * themselves — a register's All / Draft / Approved — so they become chips instead, with the same
 * counts. `PmShell` hands the element to `PmContent`, which renders it below the page's header.
 */
export function PmSidebar(props: PmSidebarProps) {
  const inModuleShell = useContext(PmInModuleShellContext);
  const host = useContext(PmRailHostContext);
  if (host) return <PmRailToHost host={host} {...props} />;
  return inModuleShell ? <PmViewChips {...props} /> : <PmSidebarRail {...props} />;
}

/**
 * A screen's rail, handed to the sidebar it sits in — a Project Management sub-module's own
 * (`PmSubmoduleShell`) — instead of drawn on the page. The sidebar lists the views under the
 * screen's entry, puts the links' counts on the entries they lead to, and lists any link it does
 * not already have. Nothing is drawn here.
 */
export interface PmHostedRail {
  title: string;
  views: Array<{ value: string; label: string; icon: LucideIcon; count?: number }>;
  activeValue?: string;
  links: Array<{ href: string; label: string; icon: LucideIcon; count?: number; disabled?: boolean }>;
}

export const PmRailHostContext = createContext<((rail: PmHostedRail | null) => void) | null>(null);

function PmRailToHost({
  host,
  title,
  groups,
  footerLinks,
  activeValue,
}: PmSidebarProps & { host: (rail: PmHostedRail | null) => void }) {
  const rail: PmHostedRail = {
    title,
    activeValue,
    views: groups.flatMap((group) =>
      "views" in group
        ? group.views.map(({ value, label, icon, count }) => ({ value, label, icon, count }))
        : [],
    ),
    links: [...groups.flatMap((group) => ("links" in group ? group.links : [])), ...(footerLinks ?? [])].map(
      ({ href, label, icon, count, disabled }) => ({ href, label, icon, count, disabled }),
    ),
  };
  // The rail is rebuilt every render; hand it over only when what it shows has changed.
  const signature = JSON.stringify([
    rail.title,
    rail.activeValue,
    rail.views.map((view) => [view.value, view.label, view.count]),
    rail.links.map((link) => [link.href, link.label, link.count, link.disabled]),
  ]);
  useEffect(() => {
    host(rail);
    // `signature` stands for `rail`, which is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, signature]);
  useEffect(() => () => host(null), [host]);
  return null;
}

function PmViewChips({ groups, activeValue, onChange }: PmSidebarProps) {
  const chipClass = (active: boolean, disabled = false) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold no-underline transition-colors",
      disabled
        ? "pointer-events-none border-border/60 bg-card text-muted-foreground opacity-40"
        : active
          ? "border-transparent bg-primary text-primary-foreground"
          : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
    );
  const count = (value: number | undefined, active: boolean) =>
    value === undefined ? null : (
      <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", active ? "bg-white/20" : "bg-muted")}>
        {value}
      </span>
    );

  const entries = groups.flatMap((group) =>
    "views" in group
      ? group.views.map((view) => {
          const active = view.value === activeValue;
          return (
            <button
              key={`view:${view.value}`}
              type="button"
              onClick={() => onChange?.(view.value)}
              aria-pressed={active}
              className={chipClass(active)}
            >
              <view.icon className="h-3.5 w-3.5" aria-hidden="true" />
              {view.label}
              {count(view.count, active)}
            </button>
          );
        })
      : group.links.map((link) => (
          <Link
            key={`link:${link.href}`}
            href={link.href}
            aria-current={link.active ? "page" : undefined}
            aria-disabled={link.disabled || undefined}
            className={chipClass(Boolean(link.active), link.disabled)}
          >
            <link.icon className="h-3.5 w-3.5" aria-hidden="true" />
            {link.label}
            {count(link.count, Boolean(link.active))}
          </Link>
        )),
  );

  if (!entries.length) return null;
  return (
    <nav aria-label="Views" className="flex flex-wrap gap-1.5">
      {entries}
    </nav>
  );
}

/* ── Shell + topbar ─────────────────────────────────────────────────────────────────────────── */

/**
 * Wraps the sidebar and the scrolling column beside it.
 *
 * No padding and no negative margins: `AppShell` hands its children a bare `flex-grow` div, and
 * the page padding every other screen has comes from that screen's own `<main>` — which this
 * replaces. So the shell already sits flush against the window, and the sidebar reaches the left
 * edge and the topbar's border runs the full width without any margin trickery. Padding is applied
 * inside, by `PmTopbar` and `PmContent`.
 */
export function PmShell({
  sidebar,
  children,
}: {
  /**
   * Omit on a focused create/edit form. A form has no views to switch between, and a nav rail
   * beside it is navigation competing with the thing you came to fill in — so those screens run
   * full width, with the breadcrumb and the save action carrying the wayfinding instead.
   *
   * Dropped entirely inside a module shell: that page already has the module's sidebar, and two
   * rails side by side is two sets of navigation for one screen. A screen that does this should
   * offer its views another way — `usePmInModuleShell` is how it finds out.
   */
  sidebar?: ReactNode;
  children: ReactNode;
}) {
  const inModuleShell = useContext(PmInModuleShellContext);

  if (inModuleShell) {
    return (
      <PmRailContext.Provider value={sidebar ?? null}>
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </PmRailContext.Provider>
    );
  }

  // A column below `lg`, so the sidebar's phone strip sits above the content, not beside it.
  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col md:min-h-[calc(100dvh-4rem)] lg:flex-row">
      {sidebar}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

/* ── Content furniture ──────────────────────────────────────────────────────────────────────── */

/**
 * Set by a layout that hosts PM-kit pages inside the shared `ModuleShell` (Subcontractors), whose
 * content column already pads and is the page's `<main>`. `PmContent` then adds neither.
 */
const PmInModuleShellContext = createContext(false);

/** The screen's rail, handed from `PmShell` to `PmContent` inside a module shell (as chips). */
const PmRailContext = createContext<ReactNode>(null);

/**
 * True on a page hosted inside the shared ModuleShell.
 *
 * A screen asks because the module already supplies the sidebar and the back link: its own
 * view rail would be a second one, and its own "back to the hub" would leave the module.
 */
export const usePmInModuleShell = (): boolean => useContext(PmInModuleShellContext);
export function PmInModuleShell({ children }: { children: ReactNode }) {
  return <PmInModuleShellContext.Provider value>{children}</PmInModuleShellContext.Provider>;
}

/** The scrolling content area beneath the topbar. */
export function PmContent({ children, className }: { children: ReactNode; className?: string }) {
  const inModuleShell = useContext(PmInModuleShellContext);
  const rail = useContext(PmRailContext);
  // A sidebar that takes the rail over draws it itself; the element here then renders nothing.
  const railHosted = useContext(PmRailHostContext) !== null;
  if (inModuleShell) {
    return (
      <div className={cn("min-w-0 flex-1 pt-4", className)}>
        {rail ? railHosted ? rail : <div className="mb-3">{rail}</div> : null}
        {children}
      </div>
    );
  }
  return <main className={cn("min-w-0 flex-1 px-4 py-4 sm:py-5 md:px-6", className)}>{children}</main>;
}

/**
 * Screen heading with its figures alongside.
 *
 * The mockup puts the counts on the same line as the title instead of in a card header beneath it,
 * which is both shorter and more useful — "2 orders · ₹42,72,870 · 1 awaiting review" is the
 * summary somebody opened the register for.
 */
/* ── Navigation tiles ───────────────────────────────────────────────────────────────────────── */

export type PmNavCardItem = {
  icon: LucideIcon;
  title: string;
  description: string;
  href: string;
  /** Per-tile accent, e.g. `"from-sky-500 to-blue-600"`. */
  gradient?: string;
  /** Dimmed and unclickable rather than hidden, so the grid keeps one shape across users. */
  disabled?: boolean;
};

/**
 * The hub tile every Project Management landing screen uses. It is the app-wide module tile
 * (`@/components/shared/module-tile`): a centred gradient icon, bold title and two-line
 * description on a white rounded card, as the home page's "All modules" grid draws them.
 *
 * Defined once because it had been hand-copied into each hub, and the copies drifted, which is
 * precisely what made those modules read as different applications.
 */
export function PmNavCard({ item }: { item: PmNavCardItem }) {
  return <ModuleTile item={item} />;
}

/** The grid hub tiles sit in — the same one across every module. */
export function PmNavCardGrid({ children }: { children: ReactNode }) {
  return <ModuleTileGrid>{children}</ModuleTileGrid>;
}

export function PmSectionHead({
  title,
  stats = [],
  actions,
  info,
}: {
  title: string;
  /** An explanation behind an (i) beside the title, rather than a paragraph under it. */
  info?: ReactNode;
  /** `tone: "flag"` colours a figure that wants attention. */
  stats?: Array<{ label: string; value: string; tone?: "default" | "flag" }>;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-2">
      {/* The app's standard section-heading scale (`shared/page-header` → SectionHeader). */}
      <div className="flex items-center gap-1.5">
        <h2 className="text-[15px] font-semibold leading-snug tracking-tight sm:text-base">{title}</h2>
        {info ? <InfoTip label={`About ${title}`}>{info}</InfoTip> : null}
      </div>
      {stats.length > 0 && (
        <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
          {stats.map((stat) => (
            <div key={stat.label} className="flex items-baseline gap-1.5">
              <dd
                className={cn(
                  "font-semibold tabular-nums",
                  stat.tone === "flag" ? "text-amber-700" : "text-foreground",
                )}
              >
                {stat.value}
              </dd>
              <dt className={stat.tone === "flag" ? "text-amber-700" : undefined}>{stat.label}</dt>
            </div>
          ))}
        </dl>
      )}
      {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Totals bar closing a register, as the mockup's table footer. */
export function PmTableFoot({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
      <span>{left}</span>
      {right ? <span>{right}</span> : null}
    </div>
  );
}

/* ── Phone-ready building blocks ────────────────────────────────────────────────────────────── */

/**
 * One column of a register — the shared `ListColumn`, re-exported so the module's screens import
 * their register furniture from one place.
 *
 * `mobile` decides where the value lands on the phone card: `'title'` (headline), `'aside'`
 * (top-right, for a status pill), `'detail'` (the label/value grid, the default), `'footer'`
 * (a full-width actions row) or `'omit'` (desktop only).
 */
export type PmListColumn<T> = ListColumn<T>;

type PmDataListProps<T extends { id: string }> = Parameters<typeof DataList<T>>[0];

/**
 * A register that works on a phone: one card per record below `sm`, the module's dense table
 * above it — declared once, as columns, so the two cannot drift apart.
 *
 * A thin frame around the shared `DataList`. The frame is what makes it a Project Management
 * register rather than an HR one: on a desktop the table sits in the same bordered card with the
 * shared table format and the same `PmTableFoot` totals bar every register here had
 * before; on a phone the cards stand on the page by themselves, since a card inside a card is
 * just a thicker border, and the totals bar follows them as a rounded strip of its own.
 */
export function PmDataList<T extends { id: string }>({
  foot,
  className,
  tableClassName,
  empty,
  ...props
}: PmDataListProps<T> & {
  /** A totals bar under the table — usually a `PmTableFoot`. */
  foot?: ReactNode;
  /** Classes for the outer frame, e.g. a bottom margin. */
  className?: string;
}) {
  if (props.rows.length === 0) {
    return (
      <div className={cn("overflow-hidden rounded-lg border border-border/60 bg-card", className)}>
        {empty ?? <PmEmptyState title="Nothing to show" />}
      </div>
    );
  }

  return (
    <div
      className={cn(
        // Cards only: nothing renders from `sm`, so a desktop frame would be an empty box.
        !props.cardsOnly &&
          "sm:overflow-hidden sm:rounded-lg sm:border sm:border-border/60 sm:bg-card sm:shadow-sm",
        className,
      )}
    >
      <DataList
        {...props}
        frameless
        tableClassName={tableClassName}
      />
      {foot ? (
        <div className="mt-2.5 overflow-hidden rounded-lg border border-border/60 bg-card max-sm:[&>*]:border-t-0 sm:mt-0 sm:rounded-none sm:border-0">
          {foot}
        </div>
      ) : null}
    </div>
  );
}

/**
 * What a register shows when it has nothing to list: an icon, one line saying so, and optionally
 * the next step. Frame-less on purpose — `PmDataList` and a Card both supply the frame.
 */
export function PmEmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center",
        className,
      )}
    >
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-muted">
        <Icon className="h-5 w-5 text-muted-foreground" />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="max-w-sm text-[13px] text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * A form's closing buttons: full-width and stacked on a phone — the primary on top, where the
 * thumb is — and right-aligned in a row from `sm`. Put the primary action **last**.
 */
export function PmFormActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Class names that make a dialog a full-screen sheet on a phone and a centred modal above `sm`.
 *
 * The same pairing as HR's `hrDialog` — the behaviour lives in `globals.css` under
 * `.hr-mobile-dialog` (≤640px) — defined here rather than imported, because `hr-ui.tsx` drags the
 * HR rulebook along with it. Apply all four parts: on a phone the content becomes a flex column in
 * which only `.hr-dialog-body` scrolls, so a dialog given `content` but no `body` clips whatever
 * does not fit.
 */
export const PM_DIALOG = {
  content: "hr-mobile-dialog sm:max-w-lg sm:gap-4",
  contentWide: "hr-mobile-dialog sm:max-w-3xl sm:gap-4",
  /**
   * A long form: wide, capped to the viewport, scrolled in the body at every width. Pair with
   * `bodyScroll`, or the capped dialog clips on a desktop.
   */
  contentTall: "hr-mobile-dialog sm:flex sm:max-h-[90dvh] sm:max-w-5xl sm:flex-col sm:gap-4",
  header: "hr-dialog-header",
  /** Stacked fields. */
  body: "hr-dialog-body space-y-3",
  /** Stacked fields in a `contentTall` dialog: the part that scrolls. */
  bodyScroll: "hr-dialog-body space-y-3 sm:min-h-0 sm:flex-1 sm:-mx-1 sm:overflow-y-auto sm:px-1",
  /** Paired fields — one column on a phone, two from `sm` up. */
  bodyGrid: "hr-dialog-body grid grid-cols-1 gap-3 sm:grid-cols-2",
  footer: "hr-dialog-footer sm:shrink-0",
} as const;
