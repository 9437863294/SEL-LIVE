"use client";

/**
 * The Daily Progress screens' headline band: the shared Project Management `HeroBand` with the
 * module's breadcrumb (Project Management / Daily Progress / project) and, where a screen has
 * views, those views as tabs (keyboard: arrow keys move between them, focus follows).
 */

import { useEffect, useRef, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { DPR_BASE_PATH } from "@/lib/project-management-dpr";
import { dprHref } from "@/components/project-management/dpr/dpr-shell";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  HeroBand,
  type HeroBandColour,
} from "@/components/project-management/hero-band";
import { cn } from "@/lib/utils";

export interface DprReportTab<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  /** The tab's chip, light to dark. */
  colours: readonly [string, string];
}

export type DprHeroBand = Extract<HeroBandColour, "violet" | "cyan" | "rose">;

/** The band's own buttons: the white main action, and a translucent second one beside it. */
export const DPR_HERO_PRIMARY = HERO_PRIMARY_BUTTON;
export const DPR_HERO_SECONDARY = HERO_SECONDARY_BUTTON;

export function DprReportsHero<Id extends string = string>({
  mappingId,
  projectName,
  title,
  description,
  icon,
  tabs,
  active,
  onTabChange,
  actions,
  inlineActions = false,
  band = "violet",
}: {
  mappingId: string;
  projectName: string;
  title: string;
  description: string;
  icon: LucideIcon;
  /** The screen's views; a page with one view leaves them out. */
  tabs?: readonly DprReportTab<Id>[];
  active?: Id;
  onTabChange?: (next: Id) => void;
  actions?: ReactNode;
  /** The actions are icon-sized on a phone: they stay beside the title there (`HeroBand`). */
  inlineActions?: boolean;
  band?: DprHeroBand;
}) {
  const back = useBackNavigation(dprHref("/project-management", mappingId), {
    fallbackLabel: "Project Management",
  });
  const showTabs = Boolean(tabs && tabs.length > 0 && active !== undefined && onTabChange);

  // On a phone the tabs are one row that scrolls sideways: a newly chosen tab is brought fully into
  // view in that row — only the row moves, never the page.
  const stripRef = useRef<HTMLDivElement>(null);
  const shownTab = useRef(active);
  useEffect(() => {
    if (shownTab.current === active) return;
    shownTab.current = active;
    const strip = stripRef.current;
    if (!strip || active === undefined || strip.scrollWidth <= strip.clientWidth + 1) return;
    const tab = strip.querySelector<HTMLElement>(`[data-tab="${CSS.escape(active)}"]`);
    if (!tab) return;
    const box = strip.getBoundingClientRect();
    const at = tab.getBoundingClientRect();
    const margin = 12;
    const shift =
      at.left < box.left + margin ? at.left - box.left - margin : at.right > box.right - margin ? at.right - box.right + margin : 0;
    if (!shift) return;
    const reduced =
      document.documentElement.dataset.motion === "reduced" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    strip.scrollBy({ left: shift, behavior: reduced ? "auto" : "smooth" });
  }, [active]);

  return (
    <HeroBand
      back={back}
      icon={icon}
      crumbs={[
        { label: "Project Management", href: "/project-management" },
        { label: "Daily Progress", href: dprHref(DPR_BASE_PATH, mappingId) },
        { label: projectName || "Project" },
      ]}
      title={title}
      description={description}
      actions={actions}
      inlineActions={inlineActions}
      band={band}
    >
      {showTabs && tabs && onTabChange ? (
        // A phone: one row of small chips that scrolls sideways, edge to edge in the band (the band
        // is px-3 there), with room above and below for the focus ring. From sm up the row wraps.
        <div
          ref={stripRef}
          className="no-scrollbar -mx-3 -my-1 flex gap-1.5 overflow-x-auto px-3 py-1 sm:mx-0 sm:my-0 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:px-0 sm:py-0"
          role="tablist"
          aria-label={`${title} views`}
        >
          {tabs.map((tab) => {
            const selected = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  const strip = event.currentTarget.parentElement;
                  const index = tabs.findIndex((candidate) => candidate.id === tab.id);
                  const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
                  onTabChange(next.id);
                  // Focus follows the selection, as in any tab strip.
                  requestAnimationFrame(() => strip?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus());
                }}
                data-tab={tab.id}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[11px] border py-1 pl-1 pr-2.5 text-[13px] font-bold backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:gap-2 sm:rounded-[13px] sm:py-1.5 sm:pl-1.5 sm:pr-3.5 sm:text-sm",
                  selected
                    ? "border-white bg-white text-slate-900 shadow-lg"
                    : "border-white/25 bg-white/10 text-white hover:bg-white/20",
                )}
              >
                <span
                  className="flex h-5 w-5 items-center justify-center rounded-md text-white sm:h-7 sm:w-7 sm:rounded-[9px]"
                  style={{ backgroundImage: `linear-gradient(140deg, ${tab.colours[0]}, ${tab.colours[1]})` }}
                  aria-hidden="true"
                >
                  <tab.icon className="h-3 w-3 sm:h-[15px] sm:w-[15px]" />
                </span>
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </HeroBand>
  );
}
