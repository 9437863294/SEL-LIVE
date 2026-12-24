"use client";

/**
 * Starting a baseline: from the project's BOQ, one line for each scope and category, or from a
 * baseline it already has. Copying one is how a project is planned again, because an approved
 * baseline is never edited.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import {
  loadBoqGroups,
  type BaselineData,
  type NewBaseline,
} from "@/components/project-management/controls/baseline-data";
import { SaveFailure, failureMessage, focusWindow } from "@/components/project-management/controls/baseline-frame";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BASELINE_TYPES,
  BASELINE_VALUE_BASES,
  baselineValueBasisLabels,
  copyBaselineAsDraft,
  resolveActiveBaseline,
  suggestBaselineType,
  type BaselineType,
  type BaselineValueBasis,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import {
  BASELINE_TYPE_NAMES,
  MAX_BASELINE_LABEL,
  suggestBaselineLabel,
  validateBaselineLabel,
} from "@/lib/project-control-baseline-form";
import {
  baselineLinesFromBoq,
  suggestValueBasis,
  totalBoqGroups,
  type BoqGroup,
} from "@/lib/project-control-boq-groups";
import { cn } from "@/lib/utils";

const FROM_BOQ = "boq";

export const KIND_HELP = (
  <>
    B0 is the first plan the project is held to; B1, B2 and so on are later plans that replace it. Tender price is
    what was priced at the time of the bid: it is kept to compare with, and never becomes the plan in force.
  </>
);

type BoqRead = { projectId: string; attempt: number; groups: BoqGroup[] | null };

export function BaselineNewDialog({
  open,
  data,
  copyOf,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  data: BaselineData;
  /** The baseline to copy, chosen before the window opened; the BOQ when left out. */
  copyOf?: ProjectBaseline | null;
  onOpenChange: (open: boolean) => void;
  onCreated: (baseline: ProjectBaseline) => void;
}) {
  // A window of its own for each opening, so nothing typed for the last baseline is left in it.
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening((count) => count + 1);
  }
  const [isSaving, setIsSaving] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(next) => (isSaving && !next ? undefined : onOpenChange(next))}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")}
        minimisable={false}
        onOpenAutoFocus={focusWindow}
      >
        <NewBaselineForm
          key={opening}
          data={data}
          copyOf={copyOf ?? null}
          isSaving={isSaving}
          onSaving={setIsSaving}
          onClose={() => onOpenChange(false)}
          onCreated={onCreated}
        />
      </DialogContent>
    </Dialog>
  );
}

function NewBaselineForm({
  data,
  copyOf,
  isSaving,
  onSaving,
  onClose,
  onCreated,
}: {
  data: BaselineData;
  copyOf: ProjectBaseline | null;
  isSaving: boolean;
  onSaving: (isSaving: boolean) => void;
  onClose: () => void;
  onCreated: (baseline: ProjectBaseline) => void;
}) {
  const { baselines, createBaseline } = data;
  const projectId = data.project?.globalProjectId ?? "";
  const [sourceId, setSourceId] = useState(copyOf?.id ?? FROM_BOQ);
  const [type, setType] = useState<BaselineType>(() => suggestBaselineType(baselines));
  /** `null` until a name is typed: until then it follows the kind. */
  const [typedLabel, setTypedLabel] = useState<string | null>(null);
  const [chosenBasis, setChosenBasis] = useState<BaselineValueBasis | null>(null);
  const [note, setNote] = useState("");
  const [isChecked, setIsChecked] = useState(false);
  const [failure, setFailure] = useState("");

  const source = baselines.find((baseline) => baseline.id === sourceId) ?? null;
  const active = resolveActiveBaseline(baselines);

  /* The BOQ, read once it is wanted. */
  const [attempt, setAttempt] = useState(0);
  const [boq, setBoq] = useState<BoqRead | null>(null);
  const needsBoq = !source && Boolean(projectId);
  useEffect(() => {
    if (!needsBoq) return;
    let stale = false;
    loadBoqGroups(projectId)
      .then((groups) => {
        if (!stale) setBoq({ projectId, attempt, groups });
      })
      .catch((error: unknown) => {
        console.error("Failed to load the BOQ for a baseline:", error);
        if (!stale) setBoq({ projectId, attempt, groups: null });
      });
    return () => {
      stale = true;
    };
  }, [attempt, needsBoq, projectId]);
  const groups = boq?.projectId === projectId ? boq.groups : null;
  const hasBoqFailed = boq?.projectId === projectId && boq.attempt === attempt && !boq.groups;
  const isReadingBoq = needsBoq && !groups && !hasBoqFailed;

  const label = typedLabel ?? suggestBaselineLabel(type);
  const labelProblem = validateBaselineLabel(label, baselines);
  const basis = chosenBasis ?? (groups ? suggestValueBasis(groups) : "budget");
  const canCreate = source ? source.lines.length > 0 : Boolean(groups?.length);
  useUnsavedGuard((typedLabel !== null || note.trim() !== "") && !isSaving);

  const create = async () => {
    setIsChecked(true);
    if (labelProblem) {
      document.getElementById("new-baseline-label")?.focus();
      return;
    }
    if (isSaving || !canCreate) return;
    onSaving(true);
    setFailure("");
    const input: NewBaseline = source
      ? {
          label,
          type,
          note,
          lines: copyBaselineAsDraft(source, baselines, { type, label }).lines,
          valueBasis: source.valueBasis ?? "budget",
          copiedFrom: source,
        }
      : { label, type, note, lines: baselineLinesFromBoq(groups ?? [], basis), valueBasis: basis };
    try {
      onCreated(await createBaseline(input));
    } catch (error) {
      setFailure(failureMessage(error));
    } finally {
      onSaving(false);
    }
  };

  return (
    <>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle>New baseline</DialogTitle>
        <DialogDescription>It starts as a draft. Nothing is measured against it until it is approved.</DialogDescription>
      </DialogHeader>

      <div className={cn(PM_DIALOG.bodyScroll, "space-y-4 sm:pb-1")}>
        {baselines.length ? (
          <FieldFrame
            id="new-baseline-source"
            label="Start from"
            help="From the BOQ, there is one line for each scope and category, at the BOQ’s value and dates. A copy has the same lines, budgets and dates as the baseline it is made from."
          >
            {() => (
              <Select value={sourceId} onValueChange={setSourceId} disabled={isSaving}>
                <SelectTrigger id="new-baseline-source" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={FROM_BOQ}>The project’s BOQ</SelectItem>
                  {[...baselines].reverse().map((baseline) => (
                    <SelectItem key={baseline.id} value={baseline.id}>
                      Copy of {baseline.label || baseline.type}
                      {baseline.id === active?.id ? ", the plan in force" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldFrame>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FieldFrame id="new-baseline-type" label="Kind" help={KIND_HELP}>
            {() => (
              <Select value={type} onValueChange={(next) => setType(next as BaselineType)} disabled={isSaving}>
                <SelectTrigger id="new-baseline-type" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BASELINE_TYPES.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {BASELINE_TYPE_NAMES[entry]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldFrame>
          <FieldFrame id="new-baseline-label" label="Name" required error={isChecked ? labelProblem : undefined}>
            {({ describedBy }) => (
              <Input
                id="new-baseline-label"
                value={label}
                maxLength={MAX_BASELINE_LABEL}
                disabled={isSaving}
                onChange={(event) => setTypedLabel(event.target.value)}
                aria-required="true"
                aria-describedby={describedBy}
                aria-invalid={(isChecked && Boolean(labelProblem)) || undefined}
                className={cn(isChecked && labelProblem && "border-rose-500 focus-visible:ring-rose-500")}
              />
            )}
          </FieldFrame>
        </div>

        {source ? (
          <p className="text-sm text-muted-foreground">
            {source.lines.length === 1 ? "1 line" : `${source.lines.length.toLocaleString("en-IN")} lines`} will be
            copied, worth {formatINRCompact(source.lines.reduce((sum, line) => sum + line.budgetValue, 0))}. The BOQ may
            have changed since: the draft can be brought up to date with it.
          </p>
        ) : isReadingBoq ? (
          <div className="space-y-2" aria-busy="true" aria-label="Reading the BOQ">
            <Skeleton className="h-4 w-24" />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
          </div>
        ) : hasBoqFailed ? (
          <PmLoadError
            message="The BOQ could not be read. Check the connection and try again."
            onRetry={() => setAttempt((count) => count + 1)}
          />
        ) : !groups?.length ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
            This project’s BOQ has no lines, so there is nothing to plan yet.{" "}
            <Link
              href={`/project-management/boq?project=${encodeURIComponent(data.project?.mappingId ?? "")}`}
              className="font-semibold underline underline-offset-2"
            >
              Open the BOQ
            </Link>
          </p>
        ) : (
          <BasisChoice groups={groups} basis={basis} disabled={isSaving} onChange={setChosenBasis} />
        )}

        <FieldFrame id="new-baseline-note" label="Note">
          {() => (
            <Textarea
              id="new-baseline-note"
              rows={2}
              value={note}
              maxLength={1000}
              disabled={isSaving}
              placeholder="Why this plan is being made"
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </FieldFrame>
        <SaveFailure message={failure} />
      </div>

      <DialogFooter className={PM_DIALOG.footer}>
        <Button type="button" variant="outline" disabled={isSaving} onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={isSaving || !canCreate} onClick={() => void create()}>
          {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {isSaving ? "Creating" : "Create draft"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Which of the BOQ's prices to budget with, with what each comes to and how much of the BOQ it leaves out. */
function BasisChoice({
  groups,
  basis,
  disabled,
  onChange,
}: {
  groups: readonly BoqGroup[];
  basis: BaselineValueBasis;
  disabled: boolean;
  onChange: (basis: BaselineValueBasis) => void;
}) {
  return (
    <FieldFrame
      id="new-baseline-basis"
      label="Budget each line at"
      isGroup
      help="The budget price is what the work should cost, which is what actual cost is compared with. The contract value has the margin in it, so the work would look cheaper than it is: use it only when the BOQ has no budget prices."
    >
      {({ labelledBy }) => (
        <RadioGroup
          value={basis}
          onValueChange={(next) => onChange(next as BaselineValueBasis)}
          disabled={disabled}
          aria-labelledby={labelledBy}
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {BASELINE_VALUE_BASES.map((entry) => {
            const totals = totalBoqGroups(groups, entry);
            return (
              <Label
                key={entry}
                htmlFor={`new-baseline-basis-${entry}`}
                className={cn(
                  "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border p-3 font-normal",
                  basis === entry ? "border-primary bg-primary/5" : "border-border/60",
                )}
              >
                <RadioGroupItem id={`new-baseline-basis-${entry}`} value={entry} className="mt-0.5 shrink-0" />
                <span className="min-w-0 space-y-1">
                  <span className="block text-sm font-semibold">{baselineValueBasisLabels[entry]}</span>
                  <span className="block text-lg font-extrabold leading-tight tabular-nums" title={formatINR(totals.value)}>
                    {formatINRCompact(totals.value)}
                  </span>
                  <span className={cn("block text-xs", totals.unpricedCount ? "text-amber-700" : "text-muted-foreground")}>
                    {totals.unpricedCount
                      ? `${totals.unpricedCount.toLocaleString("en-IN")} of ${totals.lineCount.toLocaleString("en-IN")} BOQ lines have no price`
                      : `All ${totals.lineCount.toLocaleString("en-IN")} BOQ lines have a price`}
                  </span>
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      )}
    </FieldFrame>
  );
}
