"use client";

/**
 * The Pictorial tab's inspector and bulk panel, from the user's revised mock-up
 * (`transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04: the sticky
 * "Inspector" and the "Bulk Progress Update" sidebar).
 *
 * `PictorialInspector` is one tower and its onward span: the picture, a block per activity with the
 * steps its recording style allows, the prerequisite and hold notes, the activity's Yes / No progress
 * fields as a checklist (the mock-up's foundation sub-stages), and what is on record. A step the
 * progress form needs nothing more for — validateTowerProgressUpdate passes with nothing added — is
 * recorded at once, dated today; any other opens the progress dialog on that status. Prerequisite
 * notes never block: lines are built out of order, as the update rules themselves allow.
 *
 * `PictorialBulkPanel` marks one activity done across the ticked towers: planBulkCompletion splits
 * them into what can be recorded at once, what is already done, what needs the form (with why) and
 * what does not apply, and only the first are written — two at a time — before the register reloads.
 *
 * Both are panels only; the caller decides whether they sit in the sticky column or a sheet. While a
 * past week is replayed (`readOnly`) everything shows as it stood and nothing can be recorded.
 */

import { useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MapPin,
  MessageSquareText,
  X,
} from "lucide-react";
import {
  TOWER_RECORDING_MODE_LABELS,
  formatTowerDate,
  isActivityComplete,
  nextActivityStatuses,
  photoKindLabel,
  spanActivityState,
  towerLabel,
  towerProgressHref,
  validateTowerProgressUpdate,
  type ProjectTower,
  type TowerActivity,
  type TowerActivityDefinition,
  type TowerActivityStatus,
} from "@/lib/project-management-tower-progress";
import {
  formatChainage,
  planBulkCompletion,
  type BulkCompletionPlan,
  type PictorialSpanView,
} from "@/lib/project-management-tower-pictorial";
import { recordTowerProgressUpdate, todayKey } from "@/lib/project-management-tower-service";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { ProgressUpdateDialog } from "./progress-update-dialog";
import { PictorialSpan, PictorialTowerSvg } from "./pictorial-drawings";
import {
  LOOK_WORD,
  lookOf,
  type Look,
  type PictorialBulkPanelProps,
  type PictorialInspectorProps,
} from "./pictorial-shared";

/* ── Shared bits ────────────────────────────────────────────────────────────────────────────── */

/**
 * Defined here, not in the contract: the replayed week's label, for the read-only note
 * ("Replaying week of 24 Nov — switch to Live to record"). Optional; without it the note says "a past week".
 */
interface ReplayLabelProp {
  replayLabel?: string;
}

const LOOK_TONE: Record<Look, StatusTone> = {
  done: "success",
  active: "warning",
  hold: "danger",
  todo: "neutral",
};

/** "Loc 12", or the tower number when it has no Location No. */
const shortName = (tower: Pick<ProjectTower, "locationNo" | "towerNo">) =>
  tower.locationNo ? `Loc ${tower.locationNo}` : tower.towerNo;

/** A bulk entry's name: the tower, or — one span of a tower stringing to several — "15 → 17". */
const entryName = (entry: { tower: ProjectTower; spanTo?: ProjectTower }) =>
  entry.spanTo ? `${shortName(entry.tower)} → ${shortName(entry.spanTo)}` : shortName(entry.tower);

/** A bulk entry's key: a tower can have an entry for each of its spans. */
const entryKey = (entry: { tower: ProjectTower; spanTo?: ProjectTower }) =>
  entry.spanTo ? `${entry.tower.id}>${entry.spanTo.id}` : entry.tower.id;

/** Two tasks at a time — a site link is slow, and every update reloads its tower. */
async function runTwoAtATime<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await task(item);
    }
  };
  await Promise.all([worker(), worker()]);
}

function ReadOnlyNote({ replayLabel }: { replayLabel?: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Replaying {replayLabel ? `the week of ${replayLabel}` : "a past week"} — switch to Live to record.</span>
    </div>
  );
}

/* ── Inspector ──────────────────────────────────────────────────────────────────────────────── */

export function PictorialInspector({
  item,
  allItems,
  activities,
  colours,
  readOnly,
  onSelect,
  replayLabel,
  inDialog = false,
}: PictorialInspectorProps &
  ReplayLabelProp & {
    /** Opened in a dialog (the user, 2026-12-04): the header leaves room for the dialog's close. */
    inDialog?: boolean;
  }) {
  const { mappingId, project, settings, actor, permissions, reload } = useTowerProgress();
  const { toast } = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // `spanToId`: the span the form opens on — one of a tower stringing to several.
  const [dialog, setDialog] = useState<{
    activity: TowerActivity;
    status?: TowerActivityStatus;
    spanToId?: string;
  } | null>(null);

  const canRecord = !readOnly && permissions.updateProgress && Boolean(project && actor);
  const numberOf = (key: string) => settings.activities.findIndex((entry) => entry.key === key) + 1;
  const labelOf = (key: string) => activities.find((definition) => definition.key === key)?.label ?? key;

  const index = item ? allItems.findIndex((entry) => entry.tower.id === item.tower.id) : -1;
  const previous = index > 0 ? allItems[index - 1] : undefined;
  const following = index >= 0 ? allItems[index + 1] : undefined;

  const towerActivities = activities.filter((definition) => definition.measure === "tower");
  const spanActivities = activities.filter((definition) => definition.measure === "span");
  const runsErection = activities.some((definition) => definition.key === "erection");

  /** What is on record now (the register, whatever week is being replayed). */
  const record = useMemo(() => {
    if (!item) return null;
    const states = activities
      .map((definition) => ({ definition, state: item.tower.activities[definition.key] }))
      .filter((entry) => Boolean(entry.state));
    const latest = [...states]
      .filter((entry) => entry.state?.lastUpdatedAt)
      .sort((a, b) => String(b.state?.lastUpdatedAt).localeCompare(String(a.state?.lastUpdatedAt)));
    const latestWithRemarks = latest.find((entry) => entry.state?.remarks?.trim());
    const photoCount = states.reduce((sum, entry) => sum + (entry.state?.photoCount ?? 0), 0);
    const missing = states.flatMap(({ definition, state }) => {
      if (!state || !isActivityComplete(state.status)) return [];
      const present = new Set(state.presentPhotoKinds ?? []);
      const gaps = definition.requiredPhotoKinds.filter((kind) => !present.has(kind));
      return gaps.length ? [`${definition.label}: ${gaps.map(photoKindLabel).join(", ")}`] : [];
    });
    return {
      lastDate: latest[0]?.state?.lastUpdatedAt,
      lastBy: latest[0]?.state?.lastUpdatedByName,
      remarks: latestWithRemarks?.state?.remarks?.trim() ?? "",
      remarksOf: latestWithRemarks?.definition.label ?? "",
      photoCount,
      missing,
    };
  }, [item, activities]);

  if (!item || !record) {
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 px-6 py-10 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
          <MapPin className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-sm font-bold">Pick a tower on the line</p>
        <p className="max-w-[16rem] text-xs text-muted-foreground">
          Its activities, its span and what is on record show here, with the steps you can record.
        </p>
      </div>
    );
  }

  const tower = item.tower;
  const forked = item.spans.length > 1;
  /** One activity block's identity: the activity, and for a span activity on a forked tower, its span. */
  const blockKey = (definition: TowerActivityDefinition, view?: PictorialSpanView) =>
    view && forked ? `${definition.key}>${view.span.to.id}` : definition.key;

  /**
   * One step, recorded at once when nothing more is needed. A span activity moves on the span its
   * block is for — on a tower stringing to several, the update names it (15 → 17; 2026-12-15).
   */
  const recordStep = async (
    definition: TowerActivityDefinition,
    toStatus: TowerActivityStatus,
    view?: PictorialSpanView,
  ) => {
    if (!canRecord || !project || !actor) return;
    const fromStatus = (view ? view.statuses[definition.key] : item.statuses[definition.key]) ?? "Not Started";
    const completing = isActivityComplete(toStatus);
    const state = view ? spanActivityState(view.span, definition.key) : tower.activities[definition.key];
    const spanTo = view && forked ? view.span.to : undefined;
    const input = {
      activity: definition.key,
      fromStatus,
      toStatus,
      progressDate: todayKey(),
      remarks: "",
      reason: "",
      quantityM: view && completing ? view.span.lengthM : undefined,
      gps: null,
      photoKinds: [],
      customFields: state?.customFields,
      ...(spanTo ? { spanToId: spanTo.id } : {}),
    };
    // Anything more to give — photographs, GPS, remarks, a reason, a length, a field — goes through
    // the progress dialog, on the status (and span) chosen here.
    const check = validateTowerProgressUpdate(input, { tower, settings });
    if (check.errors.length || check.evidenceShortfall) {
      setDialog({ activity: definition.key, status: toStatus, spanToId: spanTo?.id });
      return;
    }
    setBusyKey(blockKey(definition, view));
    try {
      const result = await recordTowerProgressUpdate(
        project,
        { ...input, tower, photos: [], evidenceShortfall: false, customFields: undefined },
        settings,
        actor,
      );
      toast({
        title: `${towerLabel(tower)}${spanTo ? ` → ${spanTo.towerNo}` : ""}: ${definition.label} → ${toStatus}`,
        description:
          [result.verificationState === "Pending" ? "Waiting for verification." : "", ...check.warnings]
            .filter(Boolean)
            .join(" ") || undefined,
      });
      await reload();
    } catch (error) {
      console.error("Failed to record progress from the pictorial inspector:", error);
      toast({ title: "Not saved", description: "The progress could not be recorded. Try again.", variant: "destructive" });
    } finally {
      setBusyKey(null);
    }
  };

  /** Out-of-sequence notes for the activity's next completion (on `view`'s span): shown, never blocking. */
  const prerequisiteNotes = (definition: TowerActivityDefinition, view?: PictorialSpanView): string[] => {
    const statusOf = (key: TowerActivity) => {
      const onSpan = view && activities.find((entry) => entry.key === key)?.measure === "span";
      return onSpan ? view.statuses[key] : item.statuses[key];
    };
    if (isActivityComplete(statusOf(definition.key) ?? "Not Started")) return [];
    const notes: string[] = [];
    if (definition.prerequisite) {
      const before = statusOf(definition.prerequisite);
      if (before && !isActivityComplete(before)) {
        notes.push(`Prerequisite: ${labelOf(definition.prerequisite)} is ${before.toLowerCase()} here.`);
      }
    }
    // The far end must stand — a bay always does.
    const far = view ? allItems.find((entry) => entry.tower.id === view.span.to.id) : undefined;
    if (far && !far.bay && runsErection && !isActivityComplete(far.statuses.erection)) {
      notes.push(`${shortName(far.tower)} at the far end is not erected yet.`);
    }
    return notes;
  };

  // A render function, not a component: a component made inside this one would remount every render.
  // `view`: the span a span activity's block records on.
  const activityBlock = (definition: TowerActivityDefinition, view?: PictorialSpanView) => {
    const status = (view ? view.statuses[definition.key] : item.statuses[definition.key]) ?? "Not Started";
    const look = lookOf(status);
    const allowed = nextActivityStatuses(status, definition.recording, definition.allowHold);
    const key = blockKey(definition, view);
    const busy = busyKey === key;
    const colour = colours[definition.key] ?? "#475569";
    // The tower's own, or this span's: a branch's holds name it, the main span's are the tower's.
    const holds = item.holds.filter(
      (hold) =>
        hold.activity === definition.key &&
        (view && !view.span.main ? hold.spanTo?.id === view.span.to.id : !hold.spanTo),
    );
    const notes = prerequisiteNotes(definition, view);
    const checklist = definition.fields.filter((field) => field.enabled && field.type === "checkbox");
    const values = (view ? spanActivityState(view.span, definition.key) : tower.activities[definition.key])?.customFields ?? {};
    const spanToId = view && forked ? view.span.to.id : undefined;

    const stepButton = (target: TowerActivityStatus, label: string, active: boolean, activeStyle?: CSSProperties) => (
      <button
        key={target}
        type="button"
        disabled={!canRecord || busy || active || !allowed.includes(target)}
        onClick={() => void recordStep(definition, target, view)}
        style={active ? activeStyle : undefined}
        className={cn(
          "min-w-0 truncate rounded-lg border px-2 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed",
          active
            ? "border-transparent text-white"
            : "border-border bg-card text-muted-foreground hover:bg-muted disabled:opacity-50",
        )}
      >
        {label}
      </button>
    );

    return (
      <div key={key} className="rounded-xl border border-border/60 bg-card p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="keep-light flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
              style={{ backgroundColor: colour }}
              aria-hidden="true"
            >
              {numberOf(definition.key)}
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold">{definition.label}</div>
              <div className="truncate text-[10.5px] text-muted-foreground">
                {TOWER_RECORDING_MODE_LABELS[definition.recording].label}
              </div>
            </div>
          </div>
          {busy ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-label="Saving" />
          ) : (
            <StatusBadge status={status} tone={LOOK_TONE[look]} dot className="shrink-0 text-[10.5px]">
              {status === "Not Started" ? LOOK_WORD.todo : status}
            </StatusBadge>
          )}
        </div>

        {definition.recording === "completeOnly" ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isActivityComplete(status) ? (
              <>
                {stepButton("Not Started", "Undo", false)}
                <span
                  className="keep-light rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                  style={{ backgroundColor: colour }}
                >
                  ✓ Completed
                </span>
              </>
            ) : (
              stepButton("Completed", "Mark completed", false)
            )}
          </div>
        ) : definition.recording === "startComplete" ? (
          <div className="grid grid-cols-3 gap-1">
            {stepButton("Not Started", "Not started", status === "Not Started", { backgroundColor: "#334155" })}
            {stepButton("In Progress", "Started", status === "In Progress", { backgroundColor: "#f59e0b" })}
            {stepButton("Completed", "Completed", isActivityComplete(status), { backgroundColor: colour })}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {allowed.length ? (
              allowed.map((target) => stepButton(target, target, false))
            ) : (
              <span className="text-xs text-muted-foreground">No step from {status}.</span>
            )}
          </div>
        )}

        {holds.map((hold) => (
          <div
            key={`${hold.activity}-${hold.status}`}
            className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800"
          >
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <b>{hold.status}</b>
              {hold.reason ? ` — ${hold.reason}` : " — no reason recorded"}
            </span>
          </div>
        ))}

        {notes.length && !readOnly ? (
          <div className="mt-2 space-y-0.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
            {notes.map((note) => (
              <div key={note} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{note} It can still be recorded.</span>
              </div>
            ))}
          </div>
        ) : null}

        {checklist.length ? (
          <ul className="mt-2 grid grid-cols-1 gap-1 border-t border-border/60 pt-2 sm:grid-cols-2" aria-label={`${definition.label} checklist`}>
            {checklist.map((field) => {
              const ticked = values[field.id] === true;
              return (
                <li key={field.id} className="flex min-w-0 items-center gap-1.5 text-[11px]">
                  <span
                    className={cn(
                      "keep-light flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border",
                      ticked ? "border-transparent text-white" : "border-border bg-card",
                    )}
                    style={ticked ? { backgroundColor: colour } : undefined}
                    aria-hidden="true"
                  >
                    {ticked ? <Check className="h-2.5 w-2.5" /> : null}
                  </span>
                  <span className={cn("truncate", ticked ? "font-medium text-foreground" : "text-muted-foreground")}>
                    {field.label}
                  </span>
                  <span className="sr-only">{ticked ? "Yes" : "No"}</span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {canRecord ? (
          <div className="mt-2 text-right">
            <button
              type="button"
              className="text-[11px] font-semibold text-violet-700 underline-offset-2 hover:underline"
              onClick={() => setDialog({ activity: definition.key, spanToId })}
            >
              With photos, remarks or another date…
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  const chainage = formatChainage(item.chainageM);
  /** A span's length as the panel writes it: "78 m", or "— m" when none is recorded. */
  const metres = (view: PictorialSpanView) =>
    view.span.lengthM && view.span.lengthM > 0 ? `${view.span.lengthM.toLocaleString("en-IN")} m` : "— m";
  const spanText = item.bay
    ? "Bay"
    : item.last
      ? "End of the line"
      : forked
        ? `Strings to ${item.spans.map((view) => shortName(view.span.to)).join(", ")}`
        : `Span ${metres(item.spans[0])}`;

  /** On record — read-only, as the mock-up's form-preview metadata. In a dialog it sits under the
   *  picture, in the narrow column; otherwise after the activities. */
  const onRecord = (
    <dl className="space-y-2 rounded-xl border border-border/60 p-3 text-xs">
      <div className="flex items-start justify-between gap-3">
        <dt className="shrink-0 font-medium text-muted-foreground">Last update</dt>
        <dd className="min-w-0 text-right font-semibold">
          {record.lastDate ? formatTowerDate(record.lastDate) : "—"}
          {record.lastBy ? <span className="block truncate text-[11px] font-normal text-muted-foreground">by {record.lastBy}</span> : null}
        </dd>
      </div>
      <div className="flex items-start justify-between gap-3">
        <dt className="flex shrink-0 items-center gap-1 font-medium text-muted-foreground">
          <MapPin className="h-3 w-3" aria-hidden="true" />
          Location fix
        </dt>
        <dd className="min-w-0 text-right">
          {typeof tower.latitude === "number" && typeof tower.longitude === "number" ? (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              {tower.latitude.toFixed(5)}, {tower.longitude.toFixed(5)}
            </span>
          ) : (
            <span className="text-muted-foreground">No coordinates</span>
          )}
        </dd>
      </div>
      <div>
        <dt className="flex items-center gap-1 font-medium text-muted-foreground">
          <MessageSquareText className="h-3 w-3" aria-hidden="true" />
          Latest remarks{record.remarksOf ? ` · ${record.remarksOf}` : ""}
        </dt>
        <dd className="mt-1 whitespace-pre-line break-words rounded-lg bg-muted/50 px-2 py-1.5 text-[11px]">
          {record.remarks || "—"}
        </dd>
      </div>
      <div>
        <dt className="flex items-center gap-1 font-medium text-muted-foreground">
          <Camera className="h-3 w-3" aria-hidden="true" />
          Site photographs
        </dt>
        <dd className="mt-1 text-[11px]">
          <span className="font-semibold">
            {record.photoCount} on record
          </span>
          {record.missing.length ? (
            <span className="mt-0.5 block text-amber-800">Still needed — {record.missing.join("; ")}</span>
          ) : record.photoCount ? (
            <span className="mt-0.5 block text-emerald-700">Every completed activity has its required photographs.</span>
          ) : null}
        </dd>
      </div>
      <div className="border-t border-border/60 pt-2 text-center">
        <Link
          className="text-xs font-semibold text-violet-700 hover:underline"
          href={towerProgressHref(mappingId, `towers/${tower.id}`)}
        >
          Open the tower page
        </Link>
      </div>
    </dl>
  );

  return (
    <div className="min-w-0">
      {/* Header: the tower, where it is, and previous / next along the line. */}
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-3",
          // Clear of the dialog's minimise / maximise / ✕ (about 90px in from sm up, the ✕ alone below).
          inDialog && "pr-12 sm:pr-28",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="keep-light flex h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-1.5 text-xs font-bold text-white">
            {tower.locationNo ?? tower.towerNo}
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3 className="truncate text-sm font-bold">{towerLabel(tower)}</h3>
              {tower.towerType ? (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                  {tower.towerType}
                </span>
              ) : null}
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              Ch. {chainage} · {spanText}
              {item.category ? ` · ${item.category === "tension" ? "Tension" : "Suspension"}` : ""}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={!previous}
            onClick={() => previous && onSelect(previous.tower.id)}
            aria-label={previous ? `Previous: ${towerLabel(previous.tower)}` : "No previous tower"}
            title="Previous tower"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={!following}
            onClick={() => following && onSelect(following.tower.id)}
            aria-label={following ? `Next: ${towerLabel(following.tower)}` : "No next tower"}
            title="Next tower"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* In a dialog it runs wide rather than tall (the user, 2026-12-04: "wider, not heavy height"):
          the picture and the record in a narrow left column, the activities two across beside it. */}
      <div className={cn("p-4", inDialog ? "grid grid-cols-1 gap-4 md:grid-cols-[15rem_minmax(0,1fr)]" : "space-y-3")}>
        <div className="min-w-0 space-y-3">
          {readOnly ? <ReadOnlyNote replayLabel={replayLabel} /> : null}
          {!readOnly && !permissions.updateProgress ? (
            <p className="text-[11px] text-muted-foreground">You can view this tower; recording progress needs Update progress.</p>
          ) : null}

          {/* The tower and its onward span, drawn as the line shows them. */}
          <div className="flex items-end justify-center gap-1 rounded-xl border border-border/60 bg-muted/30 px-2 py-3">
            <div className="w-24 shrink-0">
              <PictorialTowerSvg item={item} activities={activities} colours={colours} />
            </div>
            {!item.last ? (
              <div className="w-24 shrink-0">
                <PictorialSpan item={item} activities={activities} colours={colours} />
              </div>
            ) : null}
          </div>

          {inDialog ? onRecord : null}
        </div>

        <div className="min-w-0 space-y-3">
          {item.bay ? (
            // A bay takes no work: nothing to step through.
            <p className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
              A bay: the strings end here, and nothing is recorded on it. Record the span into it on the tower it
              comes from.
            </p>
          ) : (
            <div className={cn(inDialog ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : "space-y-3")}>
              {towerActivities.map((definition) => activityBlock(definition))}
            </div>
          )}

          {/* Each span it strings to, its main span first — 15 → 16, then 15 → 17 — with its own steps. */}
          {!item.bay && spanActivities.length
            ? item.spans.map((view) => (
                <div key={view.span.id} className="space-y-2 rounded-xl border border-border/60 bg-muted/30 p-2.5">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="min-w-0 truncate text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                      Span {shortName(tower)} → {shortName(view.span.to)} ({metres(view)})
                    </span>
                  </div>
                  <div className={cn(inDialog ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2" : "space-y-2")}>
                    {spanActivities.map((definition) => activityBlock(definition, view))}
                  </div>
                </div>
              ))
            : null}

          {inDialog ? null : onRecord}
        </div>
      </div>

      <ProgressUpdateDialog
        tower={dialog ? tower : null}
        activity={dialog?.activity ?? activities[0]?.key ?? "survey"}
        initialStatus={dialog?.status}
        initialSpanTo={dialog?.spanToId}
        open={Boolean(dialog)}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </div>
  );
}

/* ── Bulk panel ─────────────────────────────────────────────────────────────────────────────── */

interface BulkResult {
  activity: TowerActivity;
  activityLabel: string;
  /** A span activity: entries are spans, and a tower without one is "not applicable" for that. */
  perSpan: boolean;
  recorded: string[];
  /** Recorded but waiting for the site in-charge's verification. */
  pendingVerification: boolean;
  failed: Array<{ key: string; label: string }>;
  alreadyDone: string[];
  /** `spanToId`: the span the form opens on, for one span of a tower stringing to several. */
  needsForm: Array<{ key: string; towerId: string; spanToId?: string; label: string; reason: string }>;
  notApplicable: string[];
}

export function PictorialBulkPanel({
  allItems,
  activities,
  colours,
  bulkIds,
  readOnly,
  onRemove,
  onClear,
  onExit,
  replayLabel,
  inDialog = false,
}: PictorialBulkPanelProps &
  ReplayLabelProp & {
    /** Opened in a dialog: the header leaves room for the dialog's close. */
    inDialog?: boolean;
  }) {
  const { project, settings, actor, permissions, reload } = useTowerProgress();
  const { toast } = useToast();
  const [busy, setBusy] = useState<TowerActivity | null>(null);
  const [confirm, setConfirm] = useState<{ definition: TowerActivityDefinition; plan: BulkCompletionPlan } | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [formFor, setFormFor] = useState<{ towerId: string; activity: TowerActivity; spanToId?: string } | null>(null);

  const ticked = allItems.filter((item) => bulkIds.has(item.tower.id));
  const canRecord = !readOnly && permissions.updateProgress && Boolean(project && actor);
  const numberOf = (key: string) => settings.activities.findIndex((entry) => entry.key === key) + 1;
  const formTower = formFor ? allItems.find((item) => item.tower.id === formFor.towerId)?.tower ?? null : null;

  const run = async (definition: TowerActivityDefinition, plan: BulkCompletionPlan) => {
    if (!project || !actor) return;
    setBusy(definition.key);
    setResult(null);
    const recorded: string[] = [];
    const failed: BulkResult["failed"] = [];
    let pendingVerification = false;
    const today = todayKey();
    try {
      await runTwoAtATime(plan.record, async (entry) => {
        try {
          const outcome = await recordTowerProgressUpdate(
            project,
            {
              tower: entry.tower,
              activity: definition.key,
              fromStatus: entry.fromStatus,
              toStatus: "Completed",
              progressDate: today,
              remarks: "",
              reason: "",
              quantityM: entry.quantityM,
              gps: null,
              photos: [],
              evidenceShortfall: false,
              // One span of a tower stringing to several: the update names it (15 → 17).
              ...(entry.spanTo ? { spanToId: entry.spanTo.id } : {}),
            },
            settings,
            actor,
          );
          recorded.push(entryName(entry));
          if (outcome.verificationState === "Pending") pendingVerification = true;
        } catch (error) {
          console.error(`Bulk mark done failed for ${entryName(entry)}:`, error);
          failed.push({ key: entryKey(entry), label: entryName(entry) });
        }
      });
      if (recorded.length) await reload();
    } catch (error) {
      console.error("Bulk mark done stopped:", error);
    } finally {
      setBusy(null);
    }
    const summary: BulkResult = {
      activity: definition.key,
      activityLabel: definition.label,
      perSpan: definition.measure === "span",
      recorded,
      pendingVerification,
      failed,
      alreadyDone: plan.alreadyDone.map(entryName),
      needsForm: plan.needsForm.map((entry) => ({
        key: entryKey(entry),
        towerId: entry.tower.id,
        ...(entry.spanTo ? { spanToId: entry.spanTo.id } : {}),
        label: entryName(entry),
        reason: entry.reason,
      })),
      notApplicable: plan.notApplicable.map(shortName),
    };
    setResult(summary);
    toast({
      title: `${definition.label}: ${recorded.length} recorded`,
      description:
        [
          failed.length ? `${failed.length} failed` : "",
          summary.needsForm.length ? `${summary.needsForm.length} need the form` : "",
          summary.alreadyDone.length ? `${summary.alreadyDone.length} already done` : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      variant: failed.length ? "destructive" : undefined,
    });
  };

  const markDone = (definition: TowerActivityDefinition) => {
    if (!canRecord || busy) return;
    let plan: BulkCompletionPlan;
    try {
      plan = planBulkCompletion({ items: allItems, activity: definition, selectedIds: bulkIds, settings, today: todayKey() });
    } catch (error) {
      console.error("Could not plan the bulk update:", error);
      toast({ title: "Not recorded", description: "The selection could not be checked. Try again.", variant: "destructive" });
      return;
    }
    if (plan.record.length > 10) {
      setConfirm({ definition, plan });
      return;
    }
    void run(definition, plan);
  };

  const listBlock = (title: string, entries: string[], tone: "muted" | "danger") =>
    entries.length ? (
      <details className="rounded-lg border border-border/60 px-2.5 py-1.5">
        <summary className={cn("cursor-pointer text-[11px] font-semibold", tone === "danger" ? "text-red-700" : "text-muted-foreground")}>
          {title} ({entries.length})
        </summary>
        <p className="mt-1 text-[11px] text-muted-foreground">{entries.join(", ")}</p>
      </details>
    ) : null;

  return (
    <div className="min-w-0">
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-b border-violet-200 bg-violet-50 px-4 py-3",
          // Clear of the dialog's minimise / maximise / ✕ (about 90px in from sm up, the ✕ alone below).
          inDialog && "pr-12 sm:pr-28",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="keep-light flex h-8 min-w-8 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-1.5 text-xs font-bold text-white">
            {ticked.length}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-900">Bulk progress update</h3>
            <p className="truncate text-[11px] text-slate-600">Mark an activity done on the ticked towers</p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-xs text-slate-700" onClick={onExit}>
          Exit
        </Button>
      </div>

      <div className="space-y-3 p-4">
        {readOnly ? <ReadOnlyNote replayLabel={replayLabel} /> : null}

        <div className="rounded-xl border border-border/60 bg-muted/40 p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-muted-foreground">Ticked towers ({ticked.length})</span>
            {ticked.length ? (
              <button type="button" className="text-[11px] font-semibold text-violet-700 hover:underline" onClick={onClear}>
                Clear
              </button>
            ) : null}
          </div>
          {ticked.length ? (
            <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {ticked.map((item) => (
                <span
                  key={item.tower.id}
                  className="inline-flex items-center gap-0.5 rounded border border-violet-200 bg-card py-0.5 pl-2 pr-0.5 text-[11px] font-bold text-violet-700"
                >
                  {shortName(item.tower)}
                  <button
                    type="button"
                    className="rounded p-0.5 text-violet-500 hover:bg-violet-100 hover:text-violet-800"
                    onClick={() => onRemove(item.tower.id)}
                    aria-label={`Untick ${towerLabel(item.tower)}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs italic text-muted-foreground">Tap towers on the line to tick them.</p>
          )}
        </div>

        <div className={cn("space-y-2", (!canRecord || !ticked.length) && "opacity-60")}>
          <p className="text-xs font-bold">Mark completed</p>
          {activities.map((definition) => {
            const colour = colours[definition.key] ?? "#475569";
            const isBusy = busy === definition.key;
            return (
              <button
                key={definition.key}
                type="button"
                disabled={!canRecord || !ticked.length || Boolean(busy)}
                onClick={() => markDone(definition)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/60 bg-card px-3 py-2 text-left text-xs font-semibold transition hover:bg-muted disabled:cursor-not-allowed"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="keep-light flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                    style={{ backgroundColor: colour }}
                    aria-hidden="true"
                  >
                    {numberOf(definition.key)}
                  </span>
                  <span className="truncate">{definition.label}</span>
                  {definition.measure === "span" ? <span className="shrink-0 text-[10px] font-normal text-muted-foreground">per span</span> : null}
                </span>
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-label="Recording" />
                ) : (
                  <span className="shrink-0" style={{ color: colour }}>
                    Mark done →
                  </span>
                )}
              </button>
            );
          })}
          {!readOnly && !permissions.updateProgress ? (
            <p className="text-[11px] text-muted-foreground">Recording progress needs Update progress.</p>
          ) : null}
        </div>

        {result ? (
          <div className="space-y-2 rounded-xl border border-border/60 p-3" role="status">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold">{result.activityLabel}</span>
              <StatusBadge status="recorded" tone={result.recorded.length ? "success" : "neutral"}>
                Recorded {result.recorded.length}
              </StatusBadge>
            </div>
            {result.recorded.length && result.pendingVerification ? (
              <p className="text-[11px] text-muted-foreground">Waiting for the site in-charge to verify.</p>
            ) : null}
            {listBlock("Could not be saved", result.failed.map((entry) => entry.label), "danger")}
            {result.needsForm.length ? (
              <details className="rounded-lg border border-amber-200 bg-amber-50/60 px-2.5 py-1.5" open>
                <summary className="cursor-pointer text-[11px] font-semibold text-amber-900">
                  Need the form ({result.needsForm.length})
                </summary>
                <ul className="mt-1.5 space-y-1.5">
                  {result.needsForm.map((entry) => (
                    <li key={entry.key} className="flex items-start justify-between gap-2 text-[11px]">
                      <span className="min-w-0">
                        <b>{entry.label}</b>
                        <span className="block text-muted-foreground">{entry.reason}</span>
                      </span>
                      {canRecord ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 shrink-0 px-2 text-[11px]"
                          onClick={() =>
                            setFormFor({ towerId: entry.towerId, activity: result.activity, spanToId: entry.spanToId })
                          }
                        >
                          Open form
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {listBlock("Already done", result.alreadyDone, "muted")}
            {listBlock(
              result.perSpan ? "Not applicable — no span from these" : "Not applicable — bays take no work",
              result.notApplicable,
              "muted",
            )}
          </div>
        ) : null}
      </div>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Mark {confirm?.definition.label} done on {confirm?.plan.record.length}{" "}
              {confirm?.definition.measure === "span" ? "spans" : "towers"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.definition.measure === "span"
                ? "Each span gets its own progress update, dated today, with its recorded length — a tower stringing to several gets one for each. Spans that need a photograph, a field or a length are left for the form."
                : "Each tower gets its own progress update, dated today. Towers that need a photograph or a field are left for the form."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const pending = confirm;
                setConfirm(null);
                if (pending) void run(pending.definition, pending.plan);
              }}
            >
              Record {confirm?.plan.record.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ProgressUpdateDialog
        tower={formTower}
        activity={formFor?.activity ?? activities[0]?.key ?? "survey"}
        initialStatus="Completed"
        initialSpanTo={formFor?.spanToId}
        open={Boolean(formFor && formTower)}
        onOpenChange={(open) => !open && setFormFor(null)}
      />
    </div>
  );
}
