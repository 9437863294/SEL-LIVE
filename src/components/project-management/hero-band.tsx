"use client";

/**
 * The headline band of the Project Management screens, from the user's mock-ups
 * (`sel-dpr-reports-colour`, `sel-projections-colour`, `sel-dpr-register-log-settings`,
 * `sel-pm-projects-settings`): a gradient band carrying the back arrow, the page's icon, where the
 * page sits and its title, the page's actions, and an optional row under them (view tabs, a search,
 * quick links).
 *
 * No description line, on any page (the user, 2026-11-27: "don't keep descriptions, just keep title
 * and path, nothing else, and keep icon and back button — for all pages"). Callers may still pass
 * `description`; it is not shown. On a phone the band is tighter: a smaller icon and title.
 *
 * It carries `keep-light`, so the dark-compat layer leaves its white text and translucent chips
 * alone; it reads the same in both themes. Colours are plain rgba — no color-mix(), which Chrome 109
 * (the Windows 7 PCs) drops silently.
 */

import { createContext, useContext, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The band's colourings, one per screen family in the mock-ups. */
export const HERO_BANDS = {
  /** Reports, Projections, Log — violet into teal. */
  violet: [
    "radial-gradient(520px 230px at 92% 0%, rgba(251, 191, 36, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 140%, rgba(236, 72, 153, 0.63), transparent 65%)",
    "linear-gradient(115deg, #4c1d95, #7c3aed 45%, #0e7490)",
  ],
  /** DPR BOQ register. */
  cyan: [
    "radial-gradient(520px 230px at 92% 0%, rgba(34, 211, 238, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 140%, rgba(167, 139, 250, 0.63), transparent 65%)",
    "linear-gradient(115deg, #164e63, #0891b2 45%, #6d28d9)",
  ],
  /** DPR Settings. */
  rose: [
    "radial-gradient(520px 230px at 92% 0%, rgba(251, 113, 133, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 140%, rgba(251, 191, 36, 0.63), transparent 65%)",
    "linear-gradient(115deg, #831843, #db2777 45%, #7c3aed)",
  ],
  /** Projects register. */
  indigo: [
    "radial-gradient(520px 230px at 92% 0%, rgba(52, 211, 153, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(96, 165, 250, 0.63), transparent 65%)",
    "linear-gradient(115deg, #1e3a8a, #4f46e5 45%, #7c3aed)",
  ],
  /** Manage Projects. */
  blue: [
    "radial-gradient(520px 230px at 92% 0%, rgba(56, 189, 248, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(167, 139, 250, 0.63), transparent 65%)",
    "linear-gradient(115deg, #1e3a8a, #2563eb 45%, #7c3aed)",
  ],
  /** Clients. */
  iris: [
    "radial-gradient(520px 230px at 92% 0%, rgba(244, 114, 182, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(96, 165, 250, 0.63), transparent 65%)",
    "linear-gradient(115deg, #312e81, #4f46e5 45%, #7c3aed)",
  ],
  /** General Settings. */
  slate: [
    "radial-gradient(520px 230px at 92% 0%, rgba(251, 191, 36, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(52, 211, 153, 0.63), transparent 65%)",
    "linear-gradient(115deg, #0f172a, #334155 45%, #0e7490)",
  ],
  /** BOQ Settings. */
  purple: [
    "radial-gradient(520px 230px at 92% 0%, rgba(240, 171, 252, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(129, 140, 248, 0.63), transparent 65%)",
    "linear-gradient(115deg, #581c87, #9333ea 45%, #4f46e5)",
  ],
  /** JMC — emerald into teal, from the `sel-jmc-hub` mock-up. */
  emerald: [
    "radial-gradient(520px 230px at 92% 0%, rgba(253, 224, 71, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 35% 150%, rgba(34, 211, 238, 0.63), transparent 65%)",
    "linear-gradient(115deg, #064e3b, #059669 45%, #0e7490)",
  ],
  /** Tower Progress — ember into crimson, the module's orange-to-red. */
  ember: [
    "radial-gradient(520px 230px at 92% 0%, rgba(253, 224, 71, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(244, 63, 94, 0.63), transparent 65%)",
    "linear-gradient(115deg, #7c2d12, #ea580c 45%, #be123c)",
  ],
  /** Settings › Access — the Access card's amber, into burnt orange. */
  amber: [
    "radial-gradient(520px 230px at 92% 0%, rgba(253, 224, 71, 0.55), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(244, 114, 182, 0.45), transparent 65%)",
    "linear-gradient(115deg, #78350f, #d97706 48%, #c2410c)",
  ],
  /** Field Control. */
  sky: [
    "radial-gradient(520px 230px at 92% 0%, rgba(103, 232, 249, 0.63), transparent 65%)",
    "radial-gradient(520px 260px at 40% 150%, rgba(167, 139, 250, 0.63), transparent 65%)",
    "linear-gradient(115deg, #0c4a6e, #0284c7 45%, #4f46e5)",
  ],
} as const;
export type HeroBandColour = keyof typeof HERO_BANDS;

/**
 * One colouring for every band below it, whatever each screen asked for. Project Management sets it
 * so its screens share one theme (`pm-theme.tsx`); `null` leaves each screen its own colour, as on
 * Daily Progress, Tower Progress and the JMC screens Billing Recon hosts.
 */
export const HeroBandColourContext = createContext<HeroBandColour | null>(null);

/** The band's own buttons: the white main action, and a translucent second one beside it. */
export const HERO_PRIMARY_BUTTON = "rounded-xl bg-white font-extrabold text-violet-900 shadow-lg hover:bg-white/90";
export const HERO_SECONDARY_BUTTON =
  "rounded-xl border border-white/30 bg-white/10 font-extrabold text-white hover:bg-white/20 hover:text-white";
/** A search box sitting on the band. */
export const HERO_SEARCH_INPUT =
  "h-[42px] rounded-[13px] border-white/30 bg-white/10 pl-9 font-semibold text-white placeholder:text-indigo-100/80 focus-visible:border-white focus-visible:bg-white/20 focus-visible:ring-0";

const DOTS = {
  backgroundImage: "radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px)",
  backgroundSize: "18px 18px",
  WebkitMaskImage: "linear-gradient(90deg, transparent, #000 70%)",
  maskImage: "linear-gradient(90deg, transparent, #000 70%)",
} as const;

export interface HeroCrumb {
  label: string;
  href?: string;
}

export function HeroBand({
  back,
  icon: Icon,
  crumbs,
  title,
  badge,
  meta,
  actions,
  actionsClassName,
  inlineActions = false,
  children,
  band = "violet",
  className,
}: {
  /** The back arrow — pass `useBackNavigation(...)`'s result so it follows history. */
  back?: { href: string; label: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void };
  icon: LucideIcon;
  /** Where the page sits, nearest last; a `href` makes one a link. */
  crumbs?: readonly HeroCrumb[];
  title: ReactNode;
  /** A status chip or count beside the title. */
  badge?: ReactNode;
  /** Short facts under the title. */
  meta?: ReactNode;
  /** Not shown any more (the user, 2026-11-27): kept so callers that pass one need no change. */
  description?: ReactNode;
  actions?: ReactNode;
  actionsClassName?: string;
  /** The actions are icon-sized on a phone: keep them on the title's row there, not on a row of their own. */
  inlineActions?: boolean;
  /** A row under the title: view tabs, quick links. */
  children?: ReactNode;
  band?: HeroBandColour;
  className?: string;
}) {
  const moduleBand = useContext(HeroBandColourContext);
  return (
    <section
      className={cn(
        "keep-light relative overflow-hidden rounded-2xl px-3 pb-3 pt-3 text-white shadow-sm sm:rounded-3xl sm:px-6 sm:pb-5 sm:pt-5",
        className,
      )}
      style={{ backgroundImage: HERO_BANDS[moduleBand ?? band].join(", ") }}
    >
      <div className="pointer-events-none absolute inset-0" style={DOTS} aria-hidden="true" />
      <div className="relative flex flex-wrap items-center gap-2.5 sm:gap-3">
        {back ? (
          <Link
            href={back.href}
            onClick={back.onClick}
            aria-label={back.label}
            title={back.label}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:h-[38px] sm:w-[38px]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/30 bg-white/15 sm:h-11 sm:w-11 sm:rounded-2xl"
          aria-hidden="true"
        >
          <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
        </span>
        {/* Under a module's own theme the title stays beside the arrow and icon on a phone; elsewhere
            it takes a row of its own there, as those screens were designed. */}
        <div
          className={cn(
            "min-w-0 flex-1",
            inlineActions ? "sm:basis-[16rem]" : moduleBand ? "basis-[9rem] sm:basis-[16rem]" : "basis-[16rem]",
          )}
        >
          {crumbs?.length ? (
            <nav aria-label="Breadcrumb" className="truncate text-[11px] font-bold tracking-[0.06em] text-violet-200">
              {crumbs.map((crumb, index) => {
                // On a phone only the last two show ("Daily Progress / PROJECT"), as on the DPR
                // compact header — the rest would push the project off the end.
                const phoneHidden = index < crumbs.length - 2;
                const firstOnPhone = index > 0 && index === crumbs.length - 2;
                return (
                  <span key={`${crumb.label}-${index}`} className={phoneHidden ? "max-sm:hidden" : undefined}>
                    {index > 0 ? <span className={firstOnPhone ? "max-sm:hidden" : undefined}>{" / "}</span> : null}
                    {crumb.href ? (
                      <Link href={crumb.href} className="hover:text-white hover:underline">
                        {crumb.label}
                      </Link>
                    ) : (
                      <span>{crumb.label}</span>
                    )}
                  </span>
                );
              })}
            </nav>
          ) : null}
          {badge ? (
            <div className="mt-px flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="min-w-0 break-words text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">{title}</h1>
              {badge}
            </div>
          ) : (
            <h1 className="mt-px text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">{title}</h1>
          )}
          {meta}
        </div>
        {actions ? <div className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0", actionsClassName)}>{actions}</div> : null}
      </div>
      {children ? <div className="relative mt-3 sm:mt-4">{children}</div> : null}
    </section>
  );
}

/**
 * Quick-link chips on a band ("Manage Projects", "Clients"…), each with its gradient icon square.
 */
export function HeroChips({
  items,
}: {
  items: ReadonlyArray<{ key: string; label: string; icon: LucideIcon; colours: readonly [string, string]; href?: string; onClick?: () => void }>;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => {
        const inner = (
          <>
            <span
              className="flex h-5 w-5 items-center justify-center rounded-[7px]"
              style={{ backgroundImage: `linear-gradient(140deg, ${item.colours[0]}, ${item.colours[1]})` }}
              aria-hidden="true"
            >
              <item.icon className="h-3 w-3" />
            </span>
            {item.label}
          </>
        );
        const className =
          "inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 py-1.5 pl-[7px] pr-3 text-xs font-bold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
        return item.href ? (
          <Link key={item.key} href={item.href} className={className}>
            {inner}
          </Link>
        ) : (
          <button key={item.key} type="button" onClick={item.onClick} className={className}>
            {inner}
          </button>
        );
      })}
    </div>
  );
}
