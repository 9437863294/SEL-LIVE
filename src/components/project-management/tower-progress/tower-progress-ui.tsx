"use client";

/**
 * Shared chrome for the Tower Progress screens: the content column, the headline band, the three
 * guard states every screen needs, and the primitives that appear on nearly every one of them —
 * the activity status tones and a watermarked report photograph. The screens themselves are listed
 * in the module sidebar (module-layout-shell.tsx), not on each page.
 *
 * Collected here rather than repeated per page because there are ten screens plus a report engine,
 * and the guards in particular have to behave identically on all of them: a screen that renders an
 * empty table while permissions are still resolving looks like "no data" rather than "not loaded
 * yet", which is how people conclude a register has been wiped.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ImageOff,
  Loader2,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { StatusTone } from "@/components/shared/status-badge";
import {
  formatTowerDate,
  towerProgressHref,
  type TowerActivity,
  type TowerActivityStatus,
  type TowerGpsFix,
} from "@/lib/project-management-tower-progress";
import {
  downloadWatermarkedPhoto,
  watermarkLines,
  type WatermarkContext,
} from "@/lib/project-management-tower-watermark";
import { useToast } from "@/hooks/use-toast";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  HERO_SEARCH_INPUT,
  type HeroBandColour,
  type HeroCrumb,
} from "@/components/project-management/hero-band";
import { useTowerProgress } from "./tower-progress-provider";

export const TOWER_PROGRESS_GRADIENT = "from-orange-500 to-red-600";

/* ── Shell ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * A page's content column. The module shell (module-layout-shell.tsx) provides the page padding and
 * the `<main>` landmark, so this is only the vertical rhythm. Phones take 1rem card padding instead
 * of the density default (1.5rem), so a card's content is not framed in 48px of air on a 360px screen.
 */
export function TowerProgressShell({ children }: { children: ReactNode }) {
  return <div className="min-w-0 space-y-4 max-sm:[--card-pad:1rem] sm:space-y-5">{children}</div>;
}

/** The slim bar's warm colour — the settings pages use the same (settings-editor.tsx). */
export const TOWER_BAR_GRADIENT = "linear-gradient(95deg, #3b1c14 0%, #783219 35%, #c2491d 72%, #9a241b 100%)";

/** Page buttons in the slim bar, whatever classes they came with: small, so the bar stays one line. */
const BAR_ACTIONS =
  "[&_a]:h-7 [&_button]:h-7 [&_a]:rounded-md [&_button]:rounded-md [&_a]:px-2.5 [&_button]:px-2.5 [&_a]:text-[11px] [&_button]:text-[11px] [&_svg]:h-3.5 [&_svg]:w-3.5";

/**
 * The header every Tower Progress screen opens with: back (following history) and the page title,
 * the page's buttons small on the right, and — only where a page has one — a compact row of controls
 * beneath it (an activity switcher, a search). Nothing else: no icon, no path, no figures (the user,
 * 2026-12-04: "all the pages are so big titles — keep it minimum design, just keep title and back").
 * `icon`, `band`, `crumbs` and `inlineActions` are still accepted, and ignored, so no page had to
 * change to get the slim bar.
 */
export function TowerProgressHero({
  title,
  backTo,
  actions,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  band?: HeroBandColour;
  /** Where the arrow leads when there is no history to follow; defaults to the dashboard. */
  backTo?: string;
  crumbs?: HeroCrumb[];
  actions?: ReactNode;
  inlineActions?: boolean;
  /** Controls only — tabs, a search. Figures and chips do not go in the bar. */
  children?: ReactNode;
}) {
  const { mappingId } = useTowerProgress();
  const back = useBackNavigation(backTo ?? towerProgressHref(mappingId));
  return (
    <header
      className="keep-light space-y-1.5 rounded-xl px-3 py-1.5 text-white shadow-sm"
      style={{ backgroundImage: TOWER_BAR_GRADIENT }}
    >
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={back.href}
            onClick={back.onClick}
            aria-label={back.label}
            title={back.label}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/20 bg-white/15 transition hover:bg-white/25"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <h1 className="truncate text-[14px] font-bold tracking-tight">{title}</h1>
        </div>
        {actions ? (
          <div className={cn("ml-auto flex shrink-0 flex-wrap items-center gap-1.5", BAR_ACTIONS)}>{actions}</div>
        ) : null}
      </div>
      {children ? <div className="min-w-0 pb-0.5">{children}</div> : null}
    </header>
  );
}

/** The band's own buttons, re-exported so screens import one module. */
export { HERO_PRIMARY_BUTTON, HERO_SECONDARY_BUTTON, HERO_SEARCH_INPUT };

/**
 * Retired: the screens are now listed in the module sidebar (module-layout-shell.tsx). Kept as a
 * no-op so a screen that still renders it compiles; remove the call when touching the screen.
 */
export function TowerProgressNav() {
  return null;
}

/* ── Guards ─────────────────────────────────────────────────────────────────────────────────── */

export function TowerProgressLoading({ tiles = 5 }: { tiles?: number }) {
  return (
    <TowerProgressShell>
      <Skeleton className="h-12 w-full max-w-80" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: tiles }).map((_, index) => (
          <Skeleton key={index} className="h-20 rounded-xl sm:h-24" />
        ))}
      </div>
      <Skeleton className="h-96 rounded-xl" />
    </TowerProgressShell>
  );
}

export function TowerProgressAccessDenied({ what = "Tower Progress" }: { what?: string }) {
  return (
    <TowerProgressShell>
      <Card>
        <CardHeader>
          <CardTitle>Access denied</CardTitle>
          <CardDescription>You do not have permission to view {what}.</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center p-8">
          <ShieldAlert className="h-16 w-16 text-destructive" />
        </CardContent>
      </Card>
    </TowerProgressShell>
  );
}

export function TowerProgressProjectMissing() {
  return (
    <TowerProgressShell>
      <Card>
        <CardHeader>
          <CardTitle>Select a project first</CardTitle>
          <CardDescription>
            Tower Progress runs against one project. Return to Project Management and choose one.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/project-management">Select project</Link>
          </Button>
        </CardContent>
      </Card>
    </TowerProgressShell>
  );
}

/**
 * Wraps a screen in the loading / denied / no-project checks so each page body can assume it has a
 * resolved project and a loaded register. `requires` names the extra permission the screen needs
 * beyond plain View.
 */
export function TowerProgressGuard({
  children,
  requires,
  requiresLabel,
}: {
  children: ReactNode;
  requires?: boolean;
  requiresLabel?: string;
}) {
  const { isAuthLoading, isLoading, notFound, permissions, project } = useTowerProgress();

  if (isAuthLoading || isLoading) return <TowerProgressLoading />;
  if (!permissions.view) return <TowerProgressAccessDenied />;
  if (notFound || !project) return <TowerProgressProjectMissing />;
  if (requires === false) return <TowerProgressAccessDenied what={requiresLabel ?? "this screen"} />;
  return <>{children}</>;
}

/* ── Small primitives ───────────────────────────────────────────────────────────────────────── */

/**
 * Tone overrides for activity statuses, passed as `StatusBadge`'s `tone`. Empty since "Ready" was
 * retired (2026-12-02): every remaining status reads right from its word.
 */
export const ACTIVITY_STATUS_TONE: Partial<Record<TowerActivityStatus, StatusTone>> = {};

export function MetricCard({
  label,
  value,
  detail,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  tone?: "neutral" | "good" | "warn" | "bad";
}) {
  const toneClass = {
    neutral: "",
    good: "border-emerald-200 bg-emerald-50/50",
    warn: "border-amber-200 bg-amber-50/50",
    bad: "border-red-200 bg-red-50/50",
  }[tone];
  return (
    <Card className={cn(toneClass)}>
      <CardContent className="p-3 sm:p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-1 text-lg font-bold sm:text-xl">{value}</p>
        {detail ? <p className="mt-1 text-xs text-muted-foreground">{detail}</p> : null}
      </CardContent>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center sm:p-10">
      <CheckCircle2 className="h-10 w-10 text-muted-foreground" />
      <div>
        <p className="font-medium">{title}</p>
        <p className="mx-auto max-w-lg text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

/* ── Report photograph ──────────────────────────────────────────────────────────────────────── */

export interface TowerReportPhotoProps {
  url: string;
  towerNo: string;
  /** The tower's Location No; looked up from the register by tower number when not given. */
  locationNo?: string;
  activity: TowerActivity;
  progressDate: string;
  gps?: TowerGpsFix | null;
  uploadedByName?: string;
  verified?: boolean;
  /** Rendered small in a register cell rather than as a report plate. */
  compact?: boolean;
  className?: string;
}

/**
 * A photograph with its evidence caption (§20).
 *
 * The caption is an overlay rather than pixels burnt into the stored file, so the photograph itself
 * stays exactly as the site uploaded it, and the caption always reflects current tower data. It
 * prints as part of the report; the download button produces a standalone copy with the caption burnt
 * in, for when the photograph has to travel on its own.
 *
 * Plain `<img>` rather than `next/image`: these are Firebase Storage download URLs on a per-tower
 * path, so there is nothing for the image optimiser to pre-size and every URL would need a remote
 * pattern allowance.
 */
export function TowerReportPhoto({
  url,
  towerNo,
  locationNo,
  activity,
  progressDate,
  gps,
  uploadedByName,
  verified,
  compact,
  className,
}: TowerReportPhotoProps) {
  const { project, settings, towers } = useTowerProgress();
  const { toast } = useToast();
  const [isDownloading, setIsDownloading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Tower numbers are unique in a project, so every caller's photograph gets the tower's current
  // Location No without passing it — the caption always matches the register.
  const resolvedLocationNo = useMemo(
    () => locationNo ?? towers.find((tower) => tower.towerNo === towerNo)?.locationNo,
    [locationNo, towers, towerNo],
  );

  const context: WatermarkContext = {
    organisation: settings.watermarkOrganisation,
    projectName: project?.projectName ?? "",
    locationNo: resolvedLocationNo,
    towerNo,
    activity,
    progressDate,
    gps,
    uploadedByName,
    verified,
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      await downloadWatermarkedPhoto(url, context);
    } catch (error) {
      console.error("Failed to render the watermarked photograph:", error);
      toast({
        title: "Could not prepare the watermarked copy",
        description: "The photograph is still available from the tower page.",
        variant: "destructive",
      });
    } finally {
      setIsDownloading(false);
    }
  };

  if (failed) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-1 rounded-md border border-dashed bg-muted/40 text-muted-foreground",
          compact ? "h-16 w-24" : "aspect-[4/3] w-full",
          className,
        )}
      >
        <ImageOff className="h-4 w-4" />
        <span className="text-[10px]">Unavailable</span>
      </div>
    );
  }

  if (compact) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className={cn("block", className)} title="Open photograph">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={`${towerNo} ${activity}`}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-16 w-24 rounded-md border object-cover"
        />
      </a>
    );
  }

  return (
    <figure className={cn("break-inside-avoid overflow-hidden rounded-lg border bg-black", className)}>
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={`${resolvedLocationNo ? `Loc ${resolvedLocationNo} · ` : ""}${towerNo} — ${activity}`}
          loading="lazy"
          onError={() => setFailed(true)}
          className="block w-full object-cover"
        />
        <figcaption className="absolute inset-x-0 bottom-0 bg-black/65 px-2 py-1.5 text-[10px] leading-tight text-white">
          {watermarkLines(context).map((line, index) => (
            <span key={line} className={cn("block", index === 0 && "font-bold tracking-wide")}>
              {line}
            </span>
          ))}
        </figcaption>
      </div>
      <div className="flex items-center justify-between gap-2 bg-background px-2 py-1.5 print:hidden">
        <span className="truncate text-xs text-muted-foreground">
          {formatTowerDate(progressDate)}
          {verified ? " · Verified" : ""}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void handleDownload()}
          disabled={isDownloading}
          aria-label="Download watermarked copy"
          className="h-9 w-9 shrink-0 p-0 sm:h-7 sm:w-auto sm:px-2"
        >
          {isDownloading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>
    </figure>
  );
}

/** Placeholder that keeps a report's photo grid aligned when an activity has no photograph yet. */
export function MissingPhotoPlate({ label }: { label: string }) {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 break-inside-avoid rounded-lg border border-dashed bg-muted/30 text-center text-muted-foreground">
      <ImageOff className="h-5 w-5" />
      <span className="px-2 text-[11px]">{label}</span>
      <span className="text-[10px]">No photograph</span>
    </div>
  );
}
