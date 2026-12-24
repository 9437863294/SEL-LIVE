"use client";

/**
 * A record as it stands: every field the settings show, its photos and files, and what has happened
 * to it. The buttons at the foot are the ones this person may use, and step through the list the
 * record was opened from.
 */

import { useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flag,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { ControlFilesList } from "@/components/project-management/controls/control-files";
import {
  ControlStatusBadge,
  DueBadge,
  GradeBadge,
  RiskBandChip,
  controlsHref,
  formatDay,
  formatMoment,
  recordNoun,
  type ControlsData,
} from "@/components/project-management/controls/controls-ui";
import { deleteControlFiles } from "@/components/project-management/controls/use-control-files";
import { useControlPeople } from "@/components/project-management/controls/use-control-people";
import { ControlsError } from "@/components/project-management/controls/use-controls-data";
import { useFocusReturn } from "@/components/project-management/controls/use-focus-return";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  CONTROL_REGISTERS,
  controlDueState,
  isControlClosed,
  milestoneSlipDays,
  riskScore,
  type ControlField,
  type ControlRecord,
} from "@/lib/project-management-controls";
import {
  IMPACT_WORDS,
  PROBABILITY_WORDS,
  controlAgeDays,
  controlGrade,
  controlTimeline,
  slipWords,
  type ControlFormMode,
  type ControlTimelineEntry,
} from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

/** Where a record stands in the list it was opened from. */
export interface RecordPlace {
  position: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/* ── The record ─────────────────────────────────────────────────────────────────────────────── */

function valueText(field: ControlField, record: ControlRecord): string {
  const value = record.values[field.key];
  if (value === null || value === undefined || value === "") return "—";
  if (field.type === "date") return formatDay(value);
  if (typeof value !== "number") return String(value);
  if (field.key === "costExposure") return formatINR(value);
  const word = field.key === "probability" ? PROBABILITY_WORDS[value - 1] : field.key === "impact" ? IMPACT_WORDS[value - 1] : undefined;
  return word ? `${value} · ${word}` : value.toLocaleString("en-IN");
}

const dayCount = (count: number) => (count ? `${count.toLocaleString("en-IN")} day${count === 1 ? "" : "s"}` : "Less than a day");

function RecordFacts({ data, record, today }: { data: ControlsData; record: ControlRecord; today: string }) {
  const { people } = useControlPeople();
  const modes = data.settings.registers[record.register].fieldModes;
  const fields = CONTROL_REGISTERS[record.register].fields.filter((field) => modes[field.key] !== "hidden" && field.key !== "title");
  const person = record.ownerId ? people.find((entry) => entry.id === record.ownerId) : undefined;
  const score = riskScore(record);
  const slip = milestoneSlipDays(record);
  const age = record.register === "milestones" ? null : controlAgeDays(record, today);

  const facts = [
    ...fields
      .filter((field) => field.type !== "longtext")
      .map((field) => ({
        label: field.label.replace(/\s*\(.*\)$/, ""),
        value:
          field.type === "person" && person
            ? [person.code, person.name, person.detail].filter(Boolean).join(" · ")
            : valueText(field, record),
      })),
    ...(score === null ? [] : [{ label: "Score", value: `${score} of 25` }]),
    ...(slip === null ? [] : [{ label: "Slip", value: slipWords(slip) }]),
    ...(age === null ? [] : [{ label: isControlClosed(record) ? "Closed after" : "Open for", value: dayCount(age) }]),
  ];
  const texts = fields.filter((field) => field.type === "longtext");
  const filled = texts.filter((field) => record.values[field.key]);
  const blank = [
    ...texts.filter((field) => !record.values[field.key]).map((field) => field.label),
    ...(record.attachments.length ? [] : ["Photos and files"]),
  ];

  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="text-sm font-medium [overflow-wrap:anywhere]">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {filled.map((field) => (
        <section key={field.key}>
          <h3 className="text-sm font-semibold">{field.label}</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{String(record.values[field.key])}</p>
        </section>
      ))}
      {record.attachments.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            Photos and files <span className="font-normal tabular-nums text-muted-foreground">({record.attachments.length})</span>
          </h3>
          <ControlFilesList files={record.attachments} />
        </section>
      ) : null}
      {blank.length ? (
        <p className="text-[13px] text-muted-foreground">
          <span className="font-semibold">Not filled in:</span> {blank.join(", ")}
        </p>
      ) : null}
    </>
  );
}

/* ── Its history ────────────────────────────────────────────────────────────────────────────── */

const ENTRY_LOOKS: Readonly<Record<ControlTimelineEntry["kind"], { icon: LucideIcon; look: string }>> = {
  raised: { icon: Plus, look: "bg-violet-100 text-violet-700" },
  closed: { icon: Check, look: "bg-emerald-100 text-emerald-700" },
  reopened: { icon: RotateCcw, look: "bg-amber-100 text-amber-700" },
  status: { icon: ArrowRight, look: "bg-sky-100 text-sky-700" },
  edited: { icon: Pencil, look: "bg-slate-100 text-slate-700" },
};
/** Enough to see what happened last; the rest is a tap away. */
const ENTRIES_SHOWN = 5;

function RecordHistory({ record }: { record: ControlRecord }) {
  const [showsAll, setShowsAll] = useState(false);
  const entries = controlTimeline(record);
  const shown = showsAll ? entries : entries.slice(0, ENTRIES_SHOWN);
  if (!entries.length) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">History</h3>
      <ol>
        {shown.map((entry, index) => {
          const { icon: Icon, look } = ENTRY_LOOKS[entry.kind];
          return (
            <li key={`${entry.at} ${entry.lines.join(" ")}`} className="relative flex gap-3 pb-4 last:pb-0">
              {index < shown.length - 1 ? <span className="absolute bottom-1 left-3.5 top-8 w-px bg-border" aria-hidden="true" /> : null}
              <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full", look)} aria-hidden="true">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-1">
                {entry.lines.map((line) => (
                  <p key={line} className="text-sm font-medium leading-snug [overflow-wrap:anywhere]">
                    {line}
                  </p>
                ))}
                <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {entry.by}
                  {formatMoment(entry.at) ? (
                    <>
                      {" · "}
                      <time dateTime={entry.at}>{formatMoment(entry.at)}</time>
                    </>
                  ) : null}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {entries.length > ENTRIES_SHOWN ? (
        <Button type="button" variant="outline" size="sm" aria-expanded={showsAll} onClick={() => setShowsAll((current) => !current)}>
          {showsAll ? "Show the latest only" : `Show all ${entries.length}`}
        </Button>
      ) : null}
    </section>
  );
}

/* ── The dialog ─────────────────────────────────────────────────────────────────────────────── */

export function RecordViewDialog({
  data,
  record,
  today,
  place,
  onStep,
  onAct,
  onDeleted,
  onClose,
}: {
  data: ControlsData;
  record: ControlRecord;
  today: string;
  /** `null` when the list on screen does not hold this record. */
  place: RecordPlace | null;
  onStep: (id: string) => void;
  onAct: (mode: ControlFormMode) => void;
  onDeleted: (record: ControlRecord) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const isPhone = useIsMobile();
  const [isDeleting, setIsDeleting] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const rememberFocus = useFocusReturn(isDeleting);
  const [deleteError, setDeleteError] = useState<{ text: string; canReload: boolean } | null>(null);

  const { rights } = data;
  const { register } = record;
  const noun = recordNoun(register);
  const title = String(record.values.title ?? "") || record.number;
  const isClosed = isControlClosed(record);
  const canEnd = rights.edit && rights.close;
  const score = riskScore(record);
  const grade = controlGrade(record);
  const due = controlDueState(record, today, data.settings.dueSoonDays);

  const share = async () => {
    const url = `${window.location.origin}${controlsHref(register, data.project?.mappingId ?? "", { record: record.id })}`;
    if (isPhone && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `${record.number} · ${title}`, url });
        return;
      } catch (error) {
        // Put away without choosing anybody to send it to.
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copied", description: `Anybody who can see this project can open ${record.number} with it.` });
    } catch {
      toast({ title: "The link could not be copied", description: url, variant: "destructive" });
    }
  };

  const remove = async () => {
    setDeleteError(null);
    try {
      await data.deleteRecord(record);
    } catch (error) {
      if (!(error instanceof ControlsError)) console.error("Failed to delete a Project Controls record:", error);
      setDeleteError(
        error instanceof ControlsError
          ? { text: error.message, canReload: error.code !== "refused" }
          : { text: "It could not be deleted. Check the connection and try again.", canReload: false },
      );
      throw error;
    }
    deleteControlFiles(record.attachments.map((file) => file.path));
    onDeleted(record);
  };

  const ShareIcon = isPhone ? Share2 : Link2;
  const shareLabel = isPhone ? "Share link" : "Copy link";

  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent minimisable={false} className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}>
          <DialogHeader className={cn(PM_DIALOG.header, "text-left")}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-bold tabular-nums text-violet-800">{record.number}</span>
              <ControlStatusBadge status={record.status} />
              {score !== null ? <RiskBandChip score={score} /> : grade ? <GradeBadge grade={grade} /> : null}
              {due === "overdue" || due === "soon" ? (
                <DueBadge record={record} today={today} dueSoonDays={data.settings.dueSoonDays} />
              ) : null}
            </div>
            <DialogTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          </DialogHeader>

          {/* Keyed, so stepping to another record starts at its top. */}
          <div key={record.id} className={cn(PM_DIALOG.bodyScroll, "space-y-5")}>
            <RecordFacts data={data} record={record} today={today} />
            <RecordHistory record={record} />
          </div>

          <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center sm:justify-end")}>
            {place && place.total > 1 ? (
              <div className="flex items-center gap-1.5 sm:mr-auto">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={!place.previous}
                  onClick={() => place.previous && onStep(place.previous)}
                  aria-label="Previous in the list"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <span className="min-w-16 text-center text-[13px] tabular-nums text-muted-foreground" aria-live="polite">
                  {place.position.toLocaleString("en-IN")} of {place.total.toLocaleString("en-IN")}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={!place.next}
                  onClick={() => place.next && onStep(place.next)}
                  aria-label="Next in the list"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
            {rights.delete ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={moreButton}
                    type="button"
                    variant="outline"
                    className={cn(!(place && place.total > 1) && "max-sm:col-span-2")}
                  >
                    <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
                    More
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem className="min-h-10 gap-2" onSelect={() => void share()}>
                    <ShareIcon className="h-4 w-4" aria-hidden="true" />
                    {shareLabel}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="min-h-10 gap-2 text-rose-700"
                    onSelect={() => {
                      rememberFocus(moreButton.current);
                      setDeleteError(null);
                      setIsDeleting(true);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete {noun}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                type="button"
                variant="outline"
                className={cn(!(place && place.total > 1) && "max-sm:col-span-2")}
                onClick={() => void share()}
              >
                <ShareIcon className="mr-2 h-4 w-4" aria-hidden="true" />
                {shareLabel}
              </Button>
            )}
            {rights.edit ? (
              <Button type="button" variant={canEnd ? "outline" : "default"} className={cn(!canEnd && "max-sm:col-span-2")} onClick={() => onAct("edit")}>
                <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {canEnd ? (
              isClosed ? (
                <Button type="button" variant="outline" onClick={() => onAct("reopen")}>
                  <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Reopen
                </Button>
              ) : (
                <Button type="button" onClick={() => onAct("close")}>
                  {register === "milestones" ? (
                    <Flag className="mr-2 h-4 w-4" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {register === "milestones" ? "Mark achieved" : `Close ${noun}`}
                </Button>
              )
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isDeleting}
        onOpenChange={setIsDeleting}
        title={`Delete ${record.number}?`}
        description={`“${title}” goes for good, with its photos and its history.${
          isClosed ? "" : ` If it is only finished, ${register === "milestones" ? "mark it achieved" : "close it"} instead, and the register keeps it.`
        }`}
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      >
        {deleteError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 basis-40">{deleteError.text}</span>
            {deleteError.canReload ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={data.isReloading}
                onClick={() => {
                  setDeleteError(null);
                  data.reload();
                }}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Reload
              </Button>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
