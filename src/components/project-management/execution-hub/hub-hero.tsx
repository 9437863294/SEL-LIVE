"use client";

/**
 * The hub's hero band — the Civil page's hero, read for either scope.
 *
 * Back, icon, path and title, as every page header has them (no description), and beside them the
 * one picture worth having at a glance: how far the work has physically got against where the plan
 * says it should be today, what the scope's BOQ is worth, and how much of it the client has
 * certified. Every figure is a share of the scope's BOQ value (see project-management-civil-progress.ts);
 * where a register is empty it reads "—".
 *
 * No row of action buttons (the user, 2026-12-03: it did not look good, and a dashboard keeps
 * figures, not such things) — the register tiles under the hero open every screen.
 */

import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { HeroBand } from "@/components/project-management/hero-band";
import { cn } from "@/lib/utils";
import {
  EXECUTION_HUB_THEMES,
  formatHubCurrency,
  formatHubPct,
  formatHubQty,
  type HubHeroProps,
} from "./hub-shared";

/** The ring's circumference, for the stroke dash that draws the share. */
const RING_RADIUS = 26;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const clampPct = (value: number | null) => Math.min(Math.max(value ?? 0, 0), 100);

export function HubHero({ scope, mappingId, projectName, headline, isLoading }: HubHeroProps) {
  const theme = EXECUTION_HUB_THEMES[scope];
  const projectHref = `/project-management?project=${encodeURIComponent(mappingId)}`;
  const back = useBackNavigation(projectHref);
  /** One hero per page, so a per-scope id is unique; useId's colons would not survive url(#…). */
  const ringId = `hub-ring-${scope.toLowerCase()}`;
  const Icon = theme.icon;

  const kpis = [
    {
      label: `${theme.title} value`,
      value: formatHubCurrency(headline.boqValue),
      detail: `${formatHubQty(headline.boqLineCount)} BOQ item${headline.boqLineCount === 1 ? "" : "s"}`,
      hot: false,
    },
    {
      label: "Certified by JMC",
      value: formatHubCurrency(headline.certifiedValue),
      detail: `${formatHubPct(headline.certifiedPct)} · ${formatHubQty(headline.certifiedEntryCount)} JMC${headline.certifiedEntryCount === 1 ? "" : "s"}`,
      hot: false,
    },
    {
      label: "JMC pending",
      value: formatHubQty(headline.openMeasurementCount),
      detail: "work done, not yet certified",
      hot: headline.openMeasurementCount > 0,
    },
  ];

  // On the band the tiles are solid; on Erection's light hero they stay translucent.
  const tile = scope === "Civil" ? "bg-card" : "bg-card/80 backdrop-blur-sm";

  const figures = (
    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      <div className={cn("col-span-2 flex items-center gap-3 rounded-2xl border border-border/50 p-3.5 lg:col-span-1", tile)}>
        {isLoading ? (
          <Skeleton className="h-[68px] w-[68px] shrink-0 rounded-full" />
        ) : (
          <svg
            viewBox="0 0 64 64"
            className="h-[68px] w-[68px] shrink-0"
            role="img"
            aria-label={`Physical progress ${formatHubPct(headline.actualPct)}`}
          >
            <defs>
              <linearGradient id={ringId} x1="0" x2="1">
                <stop offset="0" stopColor={theme.ring[0]} />
                <stop offset="0.5" stopColor={theme.ring[1]} />
                <stop offset="1" stopColor={theme.ring[2]} />
              </linearGradient>
            </defs>
            <circle cx="32" cy="32" r={RING_RADIUS} fill="none" stroke="hsl(var(--muted))" strokeWidth="6" />
            <circle
              cx="32"
              cy="32"
              r={RING_RADIUS}
              fill="none"
              stroke={`url(#${ringId})`}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${(clampPct(headline.actualPct) / 100) * RING_LENGTH} ${RING_LENGTH}`}
              transform="rotate(-90 32 32)"
            />
            <text x="32" y="36" textAnchor="middle" className="fill-foreground text-[14px] font-bold">
              {formatHubPct(headline.actualPct)}
            </text>
          </svg>
        )}
        <div className="min-w-0">
          <p className="text-sm font-bold leading-tight">Physical progress</p>
          <p className="text-[11.5px] leading-snug text-muted-foreground">
            Plan for today: {formatHubPct(headline.plannedToDatePct)}
          </p>
          {isLoading || headline.gapPoints === null ? null : (
            <p
              className={cn(
                "text-[11.5px] font-bold",
                headline.gapPoints < 0 ? "text-amber-600" : "text-emerald-600",
              )}
            >
              {headline.gapPoints < 0
                ? `${formatHubQty(Math.abs(headline.gapPoints))} pts behind`
                : headline.gapPoints > 0
                  ? `${formatHubQty(headline.gapPoints)} pts ahead`
                  : "On plan"}
            </p>
          )}
        </div>
      </div>

      {kpis.map((kpi, index) => (
        <div
          key={kpi.label}
          className={cn(
            "min-w-0 rounded-2xl border border-border/50 px-3.5 py-2.5 lg:min-w-[130px]",
            tile,
            // Three tiles under a full-width ring: the third takes a whole row on phones.
            index === kpis.length - 1 && "col-span-2 lg:col-span-1",
          )}
        >
          <p className="truncate text-[11.5px] font-bold text-muted-foreground" title={kpi.label}>
            {kpi.label}
          </p>
          {isLoading ? (
            <Skeleton className="my-1 h-6 w-20" />
          ) : (
            <p
              className={cn(
                "truncate text-xl font-extrabold leading-tight tracking-tight tabular-nums",
                kpi.hot && "text-amber-600",
              )}
              title={kpi.value}
            >
              {kpi.value}
            </p>
          )}
          <p className="truncate text-[11.5px] font-medium text-muted-foreground" title={kpi.detail}>
            {kpi.detail}
          </p>
        </div>
      ))}
    </div>
  );

  // Civil sits on the module's band like every other screen. Erection keeps this hero as it was
  // (the user asked for no change there, 2026-12-23).
  if (scope === "Civil") {
    return (
      <HeroBand
        back={back}
        icon={Icon}
        crumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: projectName || "Project", href: projectHref },
        ]}
        title={theme.title}
      >
        <div className="text-foreground">{figures}</div>
      </HeroBand>
    );
  }

  return (
    <section className="relative isolate overflow-hidden rounded-3xl border border-border/50 bg-card/60 shadow-sm">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <span
          className={cn(
            "absolute -left-[5%] -top-32 h-64 w-[32rem] rounded-full blur-3xl animate-blob-drift-a motion-reduce:animate-none",
            theme.blobs[0],
          )}
        />
        <span
          className={cn(
            "absolute left-[40%] -top-36 h-64 w-[35rem] rounded-full blur-3xl animate-blob-drift-b motion-reduce:animate-none",
            theme.blobs[1],
          )}
        />
        <span
          className={cn(
            "absolute -right-[5%] -bottom-36 h-60 w-[30rem] rounded-full blur-3xl animate-blob-drift-c motion-reduce:animate-none",
            theme.blobs[2],
          )}
        />
      </div>

      <div className="grid grid-cols-1 items-center gap-5 p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          {/* Back, icon, path, title — the page-header order, with no description. */}
          <div className="flex items-center gap-3 sm:gap-3.5">
            <Button asChild variant="outline" size="icon" className="h-9 w-9 shrink-0 rounded-xl bg-card/80">
              <Link href={back.href} aria-label={back.label} title={back.label} onClick={back.onClick}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <span
              aria-hidden="true"
              className={cn(
                "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-md sm:h-14 sm:w-14",
                theme.iconGradient,
              )}
            >
              <Icon className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              {/* Phones keep the last two crumbs; the module crumb returns from `sm`. */}
              <nav
                aria-label="Breadcrumb"
                className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider text-muted-foreground"
              >
                <Link href="/project-management" className="hidden shrink-0 hover:text-foreground sm:inline">
                  Projects
                </Link>
                <ChevronRight className="hidden h-3 w-3 shrink-0 sm:block" aria-hidden="true" />
                <Link
                  href={projectHref}
                  className="min-w-0 truncate hover:text-foreground"
                  title={projectName || "Project"}
                >
                  {projectName || "Project"}
                </Link>
                <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="shrink-0 text-foreground/70">{theme.title}</span>
              </nav>
              <h1
                className={cn(
                  "bg-gradient-to-r bg-clip-text text-2xl font-extrabold leading-tight tracking-tight text-transparent sm:text-3xl",
                  theme.titleGradient,
                )}
              >
                {theme.title}
              </h1>
            </div>
          </div>
        </div>

        {figures}
      </div>
    </section>
  );
}
