"use client";

/**
 * What the Baseline, Earned value and Earned value rules screens share: the page with its path, a
 * strip of figures that can each be explained, and a list of remarks to be read in full.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, MoreHorizontal, type LucideIcon } from "lucide-react";
import { controlsHref, formatMoment } from "@/components/project-management/controls/controls-ui";
import { ControlsError } from "@/components/project-management/controls/use-controls-data";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { formatINR } from "@/lib/bill-tracking/money";
import { noteAddressChange } from "@/lib/navigation-history";
import type { ProjectBaseline } from "@/lib/project-control-baseline";
import { CONTROLS_RESOURCE } from "@/lib/project-management-controls";
import { cn } from "@/lib/utils";

/** A 36px target that takes no more room beside the label than the icon does. */
const TIP = "hr-inline-action -m-2.5 h-9 w-9";

/** An explanation beside a label, a figure or a heading. */
export function Tip({ about, children }: { about: string; children: ReactNode }) {
  return (
    <InfoTip label={`About ${about}`} className={TIP}>
      {children}
    </InfoTip>
  );
}

/** When something was last saved, from what Firestore holds or what this screen has just written. */
export function formatWhen(value: unknown): string {
  const stored = value as { toDate?: () => Date } | null | undefined;
  const date = value instanceof Date ? value : typeof stored?.toDate === "function" ? stored.toDate() : null;
  return date && !Number.isNaN(date.getTime()) ? formatMoment(date.toISOString()) : "—";
}

/** Rupees for a cell whose heading already has the ₹: "12,34,567.50". */
export const rupees = (value: number): string => formatINR(value).replace("₹", "");

/** The same for a difference, which always shows its sign. */
export const signedRupees = (value: number): string => `${value > 0 ? "+" : ""}${rupees(value)}`;

/** An amount that was worked out, such as a share of a budget: paise in it would be a pretence. */
export const wholeRupees = (value: number): string => rupees(Math.round(value) || 0);
export const signedWholeRupees = (value: number): string => signedRupees(Math.round(value) || 0);

/** A column of figures. Its heading may take two lines, so that a wide table still fits a laptop. */
export const FIGURES = "whitespace-normal tabular-nums";

/**
 * Changes the address in place, so what is on screen can be linked to and survives a reload, and
 * leaves nothing for Back to step through. Next.js keeps `useSearchParams` in step with it.
 */
export function replaceQuery(changes: Readonly<Record<string, string | null>>): void {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  noteAddressChange();
}

/** What a baseline's status comes to: of the approved ones, only one is in force. */
export function BaselineStatusBadge({
  baseline,
  isActive,
  className,
}: {
  baseline: Pick<ProjectBaseline, "status">;
  isActive: boolean;
  className?: string;
}) {
  return (
    <StatusBadge tone={baseline.status === "Approved" ? "success" : "neutral"} dot={isActive} className={className}>
      {isActive ? "In force" : baseline.status}
    </StatusBadge>
  );
}

/**
 * `onOpenAutoFocus` for a dialog whose first control is an (i) beside a label: the window itself
 * takes the focus, and Tab goes on from its top.
 */
export function focusWindow(event: Event): void {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
}

/* ── Saves that fail ────────────────────────────────────────────────────────────────────────── */

/** What to say of a save that failed: a refusal in its own words, anything else as a failure. */
export function failureMessage(
  error: unknown,
  otherwise = "Not saved. Check your connection and try again; what you entered is still here.",
): string {
  if (error instanceof ControlsError) return error.message;
  console.error("Project Controls save failed:", error);
  return otherwise;
}

/** The message, beside the button that was pressed, until the next try. */
export function SaveFailure({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

export function PlanPage({
  title,
  icon,
  project,
  parents = [],
  badge,
  actions,
  children,
}: {
  title: string;
  icon: LucideIcon;
  project: { mappingId: string; name: string } | null;
  /** The pages between Project Controls and this one, nearest last. */
  parents?: ReadonlyArray<{ label: string; href: string }>;
  badge?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { can } = useAuthorization();
  const mappingId = project?.mappingId ?? "";
  const moduleHref = mappingId
    ? `/project-management?project=${encodeURIComponent(mappingId)}`
    : "/project-management";
  const path = [
    // These screens have rights of their own: without the module's, its dashboard would turn one away.
    ...(can("View", CONTROLS_RESOURCE) ? [{ label: "Project Controls", href: controlsHref("", mappingId) }] : []),
    ...parents,
  ];
  const parent = path.at(-1) ?? { label: "Project Management", href: moduleHref };
  const history = useBackNavigation(parent.href, { fallbackLabel: `Back to ${parent.label}` });
  // A plan and its list differ only in the query, which the history rules do not tell apart: from a
  // plan, back is always the list. Any other page goes back to the one it was opened from.
  const back = parents.length
    ? { href: parent.href, label: `Back to ${parent.label}`, onClick: undefined }
    : { href: history.href, label: history.label, onClick: history.onClick };
  return (
    <PmShell>
      <PageHeader
        sticky
        icon={icon}
        title={title}
        badge={badge}
        breadcrumbs={[{ label: project?.name || "Project Management", href: moduleHref }, ...path]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={actions}
      />
      <PmContent className="space-y-4">{children}</PmContent>
    </PmShell>
  );
}

export interface PlanMenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** A link, or `onSelect` for anything else. */
  href?: string;
  onSelect?: () => void;
  isDangerous?: boolean;
}

/** The page's less common actions, behind one button at the end of the header. */
export function PlanMenu({ items }: { items: readonly PlanMenuItem[] }) {
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="More actions" title="More actions">
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {items.map(({ key, label, icon: Icon, href, onSelect, isDangerous }) => {
          const body = (
            <>
              <Icon className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
              {label}
            </>
          );
          const className = cn("min-h-9", isDangerous && "text-rose-700");
          return href ? (
            <DropdownMenuItem key={key} asChild className={className}>
              <Link href={href}>{body}</Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={key} className={className} onSelect={onSelect}>
              {body}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One block of a page. */
export const PLAN_CARD = "rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5";

/* ── Figures ────────────────────────────────────────────────────────────────────────────────── */

/**
 * Figures in one slim strip, as `DprStatStrip` draws them, with room for an explanation beside each
 * label and for a sentence where a figure is not known. Two across on a phone, so give it an even
 * number of figures.
 */
export function PlanStrip({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm",
        className,
      )}
    >
      {children}
    </section>
  );
}

const NOTE_TONES = {
  plain: "text-muted-foreground",
  good: "text-emerald-700",
  watch: "text-amber-700",
  bad: "text-rose-700",
} as const;

export type PlanTone = keyof typeof NOTE_TONES;

export function PlanStat({
  name,
  short,
  about,
  value,
  title,
  note,
  tone = "plain",
}: {
  name: string;
  /** The initials planners know the figure by. */
  short?: string;
  /** What the figure means, behind an (i). */
  about?: ReactNode;
  /** `undefined` shows a dash; say why in `note`. */
  value?: ReactNode;
  /** The figure in full, on hover. */
  title?: string;
  /** A few words under the figure, or why there is none. */
  note?: ReactNode;
  /** Colours the note, whose words already say it. */
  tone?: PlanTone;
}) {
  return (
    <div className="min-w-0 bg-card px-3 py-2.5 sm:px-3.5">
      <div className="flex min-w-0 items-center text-[11.5px] font-semibold text-muted-foreground">
        <span className="min-w-0 truncate" title={short ? `${name} (${short})` : name}>
          {name}
        </span>
        {/* Never cut off: it is what planners look for. */}
        {short ? <span className="ml-1.5 shrink-0 font-bold text-foreground">{short}</span> : null}
        {about ? (
          <span className="ml-2 inline-flex shrink-0">
            <Tip about={name}>{about}</Tip>
          </span>
        ) : null}
      </div>
      <div className="mt-0.5 truncate text-lg font-extrabold leading-tight tabular-nums" title={title}>
        {value === undefined ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Not known</span>
          </>
        ) : (
          value
        )}
      </div>
      {note ? <div className={cn("mt-0.5 break-words text-[11px] leading-snug", NOTE_TONES[tone])}>{note}</div> : null}
    </div>
  );
}

export function PlanStripSkeleton({ count, className }: { count: number; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm",
        className,
      )}
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-2 bg-card px-3 py-2.5 sm:px-3.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-2.5 w-28" />
        </div>
      ))}
    </div>
  );
}

/* ── Remarks ────────────────────────────────────────────────────────────────────────────────── */

export interface PlanNote {
  key: string;
  tone: "danger" | "warning" | "success" | "info";
  title: string;
  detail: string;
  /** A small button at the end of the line. */
  action?: ReactNode;
}

const NOTE_LOOKS: Record<PlanNote["tone"], { icon: LucideIcon; colour: string; word: string }> = {
  danger: { icon: AlertCircle, colour: "text-rose-600", word: "Problem" },
  warning: { icon: AlertTriangle, colour: "text-amber-600", word: "Warning" },
  success: { icon: CheckCircle2, colour: "text-emerald-600", word: "Good" },
  info: { icon: Info, colour: "text-sky-600", word: "Note" },
};

/**
 * Remarks on the figures. The report kit's findings list cuts each to one line, with the rest on
 * hover; here the rest is why a figure is not the whole truth, and a phone has no hover.
 */
export function PlanNotes({ title, about, notes }: { title: string; about?: ReactNode; notes: readonly PlanNote[] }) {
  if (!notes.length) return null;
  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
        <h2 className="text-sm font-bold">{title}</h2>
        {about ? <Tip about={title.toLowerCase()}>{about}</Tip> : null}
      </div>
      <ul className="divide-y divide-border/60">
        {notes.map((note) => {
          const { icon: Icon, colour, word } = NOTE_LOOKS[note.tone];
          return (
            <li key={note.key} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-2.5 text-[13px] leading-snug">
              <Icon className={cn("mt-px h-4 w-4 shrink-0", colour)} aria-hidden="true" />
              <p className="min-w-0 flex-1 basis-[14rem] break-words">
                <span className="sr-only">{word}: </span>
                <span className="font-semibold">{note.title}.</span>{" "}
                <span className="text-muted-foreground">{note.detail}</span>
              </p>
              {note.action ?? null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
