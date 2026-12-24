"use client";

/**
 * One survey entry in full — what was measured against what the BOQ says, who measured it, where,
 * the photos, and everything done to it since. The log opens it, a stage page shows it before an
 * action is taken, and the record list lists an item's earlier surveys with it.
 */

import { useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { StatusBadge } from "@/components/shared/status-badge";
import { SurveyPhotoStrip } from "@/components/survey/survey-photos";
import type { SurveyLimits } from "@/components/survey/use-survey-register";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoment, readDue } from "@/lib/project-management-jmc-desk";
import { classifySurveyDeviation, formatDeviationPct } from "@/lib/project-management-survey";
import {
  readLocation,
  readPhotos,
  surveyWaitingAt,
  type SurveyRecord,
} from "@/lib/project-management-survey-records";
import { isTerminalSurveyStatus, isWithSurveyor } from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** "+12.5", "−3", "0" — a real minus sign, so it is not mistaken for a dash. */
export function formatSignedQuantity(value: number): string {
  if (!value) return formatQuantity(0);
  return `${value > 0 ? "+" : "−"}${formatQuantity(Math.abs(value))}`;
}

/** The deviation as a share of the BOQ quantity, or "—" when the BOQ quantity is 0. */
export function deviationPctText(boqQty: number, deviationPct: number): string {
  return boqQty ? formatDeviationPct(deviationPct).replace(/^-/, "−") : "—";
}

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2 sm:col-span-3")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

export function SurveyEntryFacts({ entry, limits }: { entry: SurveyRecord; limits: SurveyLimits }) {
  const surveyedQty = toNumber(entry.surveyedQty);
  const boqQty = toNumber(entry.boqQty);
  const { deviation, deviationPct, classification } = classifySurveyDeviation(
    surveyedQty,
    boqQty,
    limits.tolerancePct,
    limits.plausibilityPct,
  );
  const location = readLocation(entry.location);
  const photos = readPhotos(entry.photos);
  const isOpen = !isTerminalSurveyStatus(entry.status);
  const due = readDue(entry.deadline, new Date());

  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      <Fact label="Measured quantity">
        <b className="tabular-nums">{formatQuantity(surveyedQty)}</b> {entry.unit}
      </Fact>
      <Fact label="BOQ quantity">
        <span className="tabular-nums">{formatQuantity(boqQty)}</span> {entry.unit}
      </Fact>
      <Fact label="Deviation">
        <span className="tabular-nums">{formatSignedQuantity(deviation)}</span>
        {boqQty ? <span className="tabular-nums"> ({deviationPctText(boqQty, deviationPct)})</span> : null}
      </Fact>
      <Fact label="Result">
        <StatusBadge status={classification} tone={pmStatusTone(classification)} />
      </Fact>
      <Fact label="Status">
        <StatusBadge status={entry.status} />
      </Fact>
      {isOpen ? (
        <>
          <Fact label={isWithSurveyor(entry) ? "Waiting for" : "Waiting at"}>{surveyWaitingAt(entry) || "—"}</Fact>
          {isWithSurveyor(entry) ? null : (
            <Fact label="Due">
              {due.date ? (
                <span className={due.state === "overdue" ? "font-medium text-rose-700" : undefined}>
                  {formatMoment(due.date)} ({due.text.toLowerCase()})
                </span>
              ) : (
                due.text
              )}
            </Fact>
          )}
        </>
      ) : null}
      <Fact label="Measured by">{entry.surveyedByName || "Not recorded"}</Fact>
      <Fact label="Recorded on">{formatMoment(entry.createdAt)}</Fact>
      {location ? (
        <Fact label="Where it was measured">
          <a
            href={`https://www.google.com/maps?q=${location.latitude},${location.longitude}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-violet-700 underline-offset-2 hover:underline"
          >
            {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Opens in a map</span>
          </a>
          {location.accuracyM !== null ? (
            <span className="block text-xs text-muted-foreground">Exact to about {location.accuracyM} m</span>
          ) : null}
        </Fact>
      ) : null}
      {entry.remarks ? (
        <Fact label="Remarks" wide>
          <span className="whitespace-pre-wrap">{entry.remarks}</span>
        </Fact>
      ) : null}
      {photos.length ? (
        <Fact label="Photos" wide>
          <SurveyPhotoStrip photos={photos} />
        </Fact>
      ) : null}
    </dl>
  );
}

/** Everything done to an entry, oldest first, starting with the measuring itself. */
export function SurveyEntryTrail({ entry }: { entry: SurveyRecord }) {
  const actions = Array.isArray(entry.actionLogs) ? entry.actionLogs : [];
  return (
    <ol className="space-y-3 border-l-2 border-border/60 pl-4 text-sm">
      <li>
        <p>
          <b className="font-semibold">Recorded</b> by {entry.surveyedByName || "someone no longer listed"}
        </p>
        <p className="text-xs text-muted-foreground">{formatMoment(entry.createdAt)}</p>
      </li>
      {actions.map((log, index) => (
        // The trail is only ever added to, so a position is a stable key.
        <li key={index}>
          <p>
            <b className="font-semibold">{log.action}</b>
            {log.stepName ? ` at ${log.stepName}` : ""} by {log.userName || "someone no longer listed"}
          </p>
          <p className="text-xs text-muted-foreground">{formatMoment(log.timestamp)}</p>
          {log.comment ? <p className="mt-0.5 whitespace-pre-wrap break-words">{log.comment}</p> : null}
        </li>
      ))}
      {!isTerminalSurveyStatus(entry.status) ? (
        <li className="text-muted-foreground">
          {isWithSurveyor(entry)
            ? `Now with ${entry.surveyedByName || "the surveyor"}, to be corrected and sent again.`
            : `Now waiting at ${entry.currentStepName || "the first stage"}.`}
        </li>
      ) : null}
    </ol>
  );
}

/** One survey, or every survey of an item, newest first. Open while `entries` is set. */
export function SurveyEntryDialog({
  entries,
  limits,
  actionFor,
  onClose,
}: {
  entries: readonly SurveyRecord[] | null;
  limits: SurveyLimits;
  /** What the person can do about the survey still open, as a button; null when nothing. */
  actionFor?: (entry: SurveyRecord) => ReactNode;
  onClose: () => void;
}) {
  // What was opened stays in place while the dialog closes, instead of blanking as it fades.
  const [shown, setShown] = useState(entries);
  if (entries && entries !== shown) setShown(entries);
  const first = shown?.[0];
  const open = shown?.find((entry) => !isTerminalSurveyStatus(entry.status));
  const action = open ? actionFor?.(open) : null;

  return (
    <Dialog open={Boolean(entries)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={PM_DIALOG.contentTall}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>
            {(shown?.length ?? 0) > 1 ? "Surveys" : "Survey"} of {first?.boqSlNo || "a BOQ item"}
          </DialogTitle>
          <DialogDescription className="line-clamp-3" title={first?.description}>
            {first?.description ?? ""}
          </DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.bodyScroll, "relative space-y-6")}>
          {(shown ?? []).map((entry) => (
            <article key={entry.id} className="space-y-5 border-b border-border/60 pb-6 last:border-b-0 last:pb-0">
              <SurveyEntryFacts entry={entry} limits={limits} />
              <section>
                <h3 className="mb-3 text-sm font-semibold">What has happened</h3>
                <SurveyEntryTrail entry={entry} />
              </section>
            </article>
          ))}
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="only:col-span-2">
              Close
            </Button>
          </DialogClose>
          {action}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
