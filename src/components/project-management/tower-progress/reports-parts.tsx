"use client";

/**
 * The pieces of the Tower Progress reports area, in the Daily Progress reports' language (gradient
 * icon chips, cards with a tinted header, count pills): what each report group and report kind looks
 * like, the hub's report card, and the report screen's band chips.
 *
 * Colours are plain hex — no color-mix(), which Chrome 109 (the Windows 7 PCs) drops silently.
 */

import { createElement, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CalendarDays,
  CalendarRange,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  Gauge,
  Grid3x3,
  History,
  Hourglass,
  Image as ImageIcon,
  ImageOff,
  Images,
  Layers,
  MapPin,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { activityDefinition } from "@/lib/project-management-tower-progress";
import type { TowerReportDefinition, TowerReportGroup } from "@/lib/project-management-tower-reports";
import { DprGradientChip, DprReportPill, type DprGradient } from "@/components/project-management/dpr/reports-parts";
import { cn } from "@/lib/utils";

export const REPORT_GROUP_META: Record<
  TowerReportGroup,
  { label: string; blurb: string; icon: LucideIcon; colours: DprGradient }
> = {
  Executive: {
    label: "Executive",
    blurb: "Where the line stands, for management and the client.",
    icon: BarChart3,
    colours: ["#8b5cf6", "#6d28d9"],
  },
  Activity: {
    label: "Activity",
    blurb: "One activity at a time — dates, contractor, the project's own fields and evidence per tower.",
    icon: Layers,
    colours: ["#f97316", "#c2410c"],
  },
  Photo: {
    label: "Photo",
    blurb: "Photographic reports, watermarked and ready to hand over.",
    icon: Camera,
    colours: ["#06b6d4", "#0e7490"],
  },
  Exception: {
    label: "Exception",
    blurb: "What is stuck, late, or claimed without proof.",
    icon: AlertTriangle,
    colours: ["#f43f5e", "#be123c"],
  },
};

/** The icon a report carries on its card and its band. */
export function reportIcon(report: TowerReportDefinition): LucideIcon {
  switch (report.id) {
    case "pending":
      return Hourglass;
    case "delayed":
      return Clock;
    case "missing-evidence":
      return ImageOff;
    case "row-blocked":
      return ShieldAlert;
    case "completed-towers":
      return CheckCircle2;
    default:
      break;
  }
  if (report.id.endsWith("-pending")) return Hourglass;
  switch (report.kind) {
    case "summary":
      return Gauge;
    case "matrix":
      return Grid3x3;
    case "daily":
      return CalendarDays;
    case "period":
      return CalendarRange;
    case "photo-pages":
      return Images;
    case "photo-rows":
      return ImageIcon;
    case "before-after":
      return ArrowLeftRight;
    case "timeline":
      return History;
    case "map":
      return MapPin;
    default:
      return report.activity ? Layers : BarChart3;
  }
}

/** The pill a report's card shows: a live count for exception reports, "Client" for client-facing. */
function ReportCardPill({ report, count }: { report: TowerReportDefinition; count?: number }) {
  if (count !== undefined) {
    // The handover list is good news when it grows; every other exception count is work to do.
    const tone = report.id === "completed-towers" ? (count > 0 ? "success" : "neutral") : count > 0 ? "danger" : "success";
    return <DprReportPill tone={tone}>{count}</DprReportPill>;
  }
  if (report.clientFacing) return <DprReportPill tone="neutral">Client</DprReportPill>;
  return null;
}

/**
 * A report on the hub: its chip (an activity report takes its activity's colour), title, what it
 * answers, and its live count. The whole card is the link.
 */
export function ReportCardLink({
  report,
  href,
  count,
}: {
  report: TowerReportDefinition;
  href: string;
  count?: number;
}) {
  const icon = reportIcon(report);
  const group = REPORT_GROUP_META[report.group];
  const activityAccent =
    report.group === "Activity" && report.activity ? activityDefinition(report.activity).accent : null;
  return (
    <Link
      href={href}
      className="group flex min-w-0 items-start gap-3 rounded-xl border border-border/60 bg-card p-3 shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-3.5"
    >
      {activityAccent ? (
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-br text-white shadow-sm",
            activityAccent,
          )}
          aria-hidden="true"
        >
          {createElement(icon, { className: "h-4 w-4" })}
        </span>
      ) : (
        <DprGradientChip
          icon={icon}
          colours={group.colours}
          className="h-9 w-9 rounded-[11px] shadow-sm"
          iconClassName="h-4 w-4"
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-start justify-between gap-2">
          <b className="min-w-0 text-sm leading-tight group-hover:underline">{report.title}</b>
          <ReportCardPill report={report} count={count} />
        </span>
        <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{report.description}</span>
      </span>
      <ChevronRight
        className="mt-2 hidden h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 sm:block"
        aria-hidden="true"
      />
    </Link>
  );
}

/** A translucent chip on the band: "48 of 186 towers", "Client-facing". */
export function BandChip({ children, icon: Icon }: { children: ReactNode; icon?: LucideIcon }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-bold text-white">
      {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
