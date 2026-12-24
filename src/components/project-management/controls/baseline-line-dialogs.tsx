"use client";

/**
 * Planning a draft's lines: one at a time — its budget, its dates, how its work is spread between
 * them — or the dates of many at once. Nothing is stored from here: the page keeps each change with
 * the rest of the draft until that is saved. Next goes straight on to the following line, because in
 * a new baseline every one of them needs its dates.
 */

import { useState } from "react";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { Tip, focusWindow } from "@/components/project-management/controls/baseline-frame";
import { Segmented } from "@/components/project-management/controls/controls-ui";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  CURVE_SHAPES,
  baselineLineLabel,
  baselineValueBasisLabels,
  curveShapeLabels,
  formatPeriodKey,
  manualCurveFrom,
  type BaselineLine,
  type BaselineLineChanges,
  type BaselineValueBasis,
  type CurveShape,
} from "@/lib/project-control-baseline";
import {
  bulkDatesFor,
  hasLineFormErrors,
  lineForm,
  lineFormMonths,
  parsePercent,
  readLineForm,
  validateBulkDates,
  type BulkDatesForm,
  type LineForm,
} from "@/lib/project-control-baseline-form";
import { LANE_LABELS, typedAmount } from "@/lib/project-control-cost";
import { EXECUTION_LANES } from "@/lib/project-control-progress";
import { cn } from "@/lib/utils";

const INVALID = "border-rose-500 focus-visible:ring-rose-500";
/** Beyond ten years the months are a mistyped date, not a plan. */
const MOST_MONTHS = 120;

const FIELD = "baseline-line";
const SHAPES = CURVE_SHAPES.map((value) => ({ value, label: curveShapeLabels[value] }));

const SPREAD_HELP = (
  <>
    How the work is spread between the two dates. Linear is the same every day, which suits material that is
    bought and delivered. An S-curve starts slowly, is fastest in the middle and finishes slowly, which suits
    construction. Month by month lets you type the share yourself.
  </>
);

/* ── One line ───────────────────────────────────────────────────────────────────────────────── */

interface Opened {
  line: BaselineLine;
  form: LineForm;
}

export function BaselineLineDialog({
  line,
  basis,
  previousId,
  nextId,
  onOpen,
  onChange,
  onRemove,
}: {
  /** The line being planned; `null` while the dialog is closed. */
  line: BaselineLine | null;
  basis: BaselineValueBasis;
  /** The lines either side of it in the table. */
  previousId?: string;
  nextId?: string;
  onOpen: (controlAccountId: string | null) => void;
  onChange: (controlAccountId: string, changes: BaselineLineChanges) => void;
  onRemove: (controlAccountId: string) => void;
}) {
  // Kept after closing, so the window does not empty while it fades.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [asking, setAsking] = useState<"close" | "remove" | null>(null);
  if (line && line !== opened?.line) setOpened({ line, form: lineForm(line) });
  if (!opened) return null;

  const { form } = opened;
  const { changes, errors } = readLineForm(form);
  const isChanged = JSON.stringify(form) !== JSON.stringify(lineForm(opened.line));
  const type = (change: Partial<LineForm>) =>
    setOpened((state) => state && { ...state, form: { ...state.form, ...change } });

  const months = lineFormMonths(form);
  const boqValue = opened.line.boqValue;
  const typedBudget = changes.budgetValue ?? 0;

  const close = () => {
    setOpened({ line: opened.line, form: lineForm(opened.line) });
    onOpen(null);
  };
  const askToClose = () => {
    if (isChanged) setAsking("close");
    else close();
  };

  /** Keeps what was typed and goes on, or points at the first thing that is wrong. */
  const keep = (next: string | null) => {
    if (hasLineFormErrors(errors)) {
      const [month] = Object.keys(errors.months);
      const wrong = errors.budget ? "budget" : errors.start ? "start" : errors.end ? "end" : `month-${month}`;
      document.getElementById(`${FIELD}-${wrong}`)?.focus();
      return;
    }
    if (isChanged) onChange(opened.line.controlAccountId, changes);
    onOpen(next);
    // The same boxes now hold another line; start again at the first of them.
    if (next) requestAnimationFrame(() => document.getElementById(`${FIELD}-budget`)?.focus());
  };

  return (
    <>
      <Dialog
        open={line !== null}
        onOpenChange={(open) => {
          if (!open) askToClose();
        }}
      >
        <DialogContent
          className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")}
          minimisable={false}
          onOpenAutoFocus={focusWindow}
        >
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="line-clamp-2 break-words pr-6" title={baselineLineLabel(opened.line)}>
              {baselineLineLabel(opened.line)}
            </DialogTitle>
            <DialogDescription>
              {opened.line.itemCount === undefined
                ? "Its budget, its dates and how its work is spread between them."
                : `${opened.line.itemCount.toLocaleString("en-IN")} BOQ ${opened.line.itemCount === 1 ? "line" : "lines"}, planned as one.`}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:pb-1")}>
            <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
              <FieldFrame
                id={`${FIELD}-budget`}
                label="Budget (₹)"
                className="sm:col-span-2"
                help="What this part of the work should cost. It is measured against this for as long as the baseline is in force."
                error={errors.budget}
                note={
                  boqValue === undefined
                    ? undefined
                    : `The BOQ’s ${baselineValueBasisLabels[basis].toLowerCase()} is ${formatINR(boqValue)}.`
                }
              >
                {({ describedBy }) => (
                  <div className="flex items-center gap-2">
                    <Input
                      id={`${FIELD}-budget`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={form.budget}
                      onChange={(event) => type({ budget: event.target.value })}
                      onBlur={() => {
                        if (!errors.budget && typedBudget > 0) type({ budget: typedAmount(typedBudget) });
                      }}
                      aria-describedby={describedBy}
                      aria-invalid={Boolean(errors.budget) || undefined}
                      className={cn("tabular-nums sm:max-w-xs", errors.budget && INVALID)}
                    />
                    {boqValue !== undefined && boqValue > 0 && boqValue !== typedBudget ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => type({ budget: typedAmount(boqValue) })}
                      >
                        Use the BOQ’s
                      </Button>
                    ) : null}
                  </div>
                )}
              </FieldFrame>

              <FieldFrame id={`${FIELD}-start`} label="Planned start" error={errors.start}>
                {({ describedBy }) => (
                  <Input
                    id={`${FIELD}-start`}
                    type="date"
                    value={form.start}
                    onChange={(event) => type({ start: event.target.value })}
                    aria-describedby={describedBy}
                    aria-invalid={Boolean(errors.start) || undefined}
                    className={cn(errors.start && INVALID)}
                  />
                )}
              </FieldFrame>
              <FieldFrame id={`${FIELD}-end`} label="Planned finish" error={errors.end}>
                {({ describedBy }) => (
                  <Input
                    id={`${FIELD}-end`}
                    type="date"
                    value={form.end}
                    min={form.start || undefined}
                    onChange={(event) => type({ end: event.target.value })}
                    aria-describedby={describedBy}
                    aria-invalid={Boolean(errors.end) || undefined}
                    className={cn(errors.end && INVALID)}
                  />
                )}
              </FieldFrame>

              <FieldFrame id={`${FIELD}-spread`} label="Spread" isGroup className="sm:col-span-2" help={SPREAD_HELP}>
                {({ labelledBy }) => (
                  <Segmented
                    id={`${FIELD}-spread`}
                    labelledBy={labelledBy}
                    value={form.curveShape}
                    options={SHAPES}
                    onChange={(curveShape) => type({ curveShape })}
                  />
                )}
              </FieldFrame>

              {form.curveShape === "manual" ? (
                <MonthlyPlan form={form} months={months} errors={errors.months} onType={type} />
              ) : null}
            </div>

            <div className="border-t border-border/60 pt-3">
              <Button
                type="button"
                variant="ghost"
                className="gap-2 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                onClick={() => setAsking("remove")}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Take this line out
              </Button>
            </div>
          </div>

          <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center")}>
            <Button type="button" variant="outline" disabled={!previousId} onClick={() => keep(previousId ?? null)}>
              <ChevronLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              className="sm:mr-auto"
              disabled={!nextId}
              onClick={() => keep(nextId ?? null)}
            >
              Next
              <ChevronRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
            </Button>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="button" onClick={() => keep(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={asking === "close"}
        onOpenChange={(open) => setAsking(open ? "close" : null)}
        title="Close without keeping the change?"
        description="What you typed for this line will be lost. The rest of the draft stays as it is."
        confirmLabel="Close"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
      />
      <ConfirmDialog
        open={asking === "remove"}
        onOpenChange={(open) => setAsking(open ? "remove" : null)}
        title="Take this line out of the baseline?"
        description={`${baselineLineLabel(opened.line)} will have no budget and no dates in this plan, and work done on it will not count as earned value. The BOQ itself is not changed.`}
        confirmLabel="Take it out"
        destructive
        onConfirm={() => onRemove(opened.line.controlAccountId)}
      />
    </>
  );
}

/** The share done by each month, typed one by one or started from a curve. */
function MonthlyPlan({
  form,
  months,
  errors,
  onType,
}: {
  form: LineForm;
  months: readonly string[];
  errors: Record<string, string>;
  onType: (change: Partial<LineForm>) => void;
}) {
  const fill = (shape: Exclude<CurveShape, "manual">) =>
    onType({
      months: Object.fromEntries(
        Object.entries(manualCurveFrom({ plannedStartDate: form.start, plannedEndDate: form.end }, shape)).map(
          ([periodKey, pct]) => [periodKey, String(pct)],
        ),
      ),
    });

  /** What a month left blank stands at: the last figure before it. */
  const held = new Map<string, number>();
  let last = 0;
  for (const periodKey of months) {
    held.set(periodKey, last);
    last = parsePercent(form.months[periodKey] ?? "") || last;
  }

  return (
    <fieldset className="min-w-0 rounded-xl border border-border/60 p-3 sm:col-span-2">
      <legend className="flex items-center gap-2 px-1 text-[13px] font-semibold">
        Done by each month (%)
        <Tip about="the monthly plan">
          How much of the whole line should be done by then, adding up: 20, 55, 100. A figure counts from the first
          day of its month. A month left blank stays at the one before it, shown in grey.
        </Tip>
      </legend>
      {!months.length ? (
        <p className="text-sm text-muted-foreground">Enter the planned start and finish first.</p>
      ) : months.length > MOST_MONTHS ? (
        <p className="text-sm text-amber-700">
          These dates are {months.length.toLocaleString("en-IN")} months apart. Check them before planning each month.
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => fill("linear")}>
              Fill evenly
            </Button>
            <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => fill("sCurve")}>
              Fill as an S-curve
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {months.map((periodKey) => {
              const id = `${FIELD}-month-${periodKey}`;
              const error = errors[periodKey];
              return (
                <div key={periodKey} className="min-w-0 space-y-1">
                  <Label htmlFor={id} className="text-xs">
                    {formatPeriodKey(periodKey)}
                  </Label>
                  <Input
                    id={id}
                    inputMode="decimal"
                    autoComplete="off"
                    value={form.months[periodKey] ?? ""}
                    placeholder={String(held.get(periodKey) ?? 0)}
                    onChange={(event) => onType({ months: { ...form.months, [periodKey]: event.target.value } })}
                    aria-invalid={Boolean(error) || undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    className={cn("text-right tabular-nums", error && INVALID)}
                  />
                  {error ? (
                    <p id={`${id}-error`} className="text-xs font-medium text-rose-700">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </fieldset>
  );
}

/* ── Many lines at once ─────────────────────────────────────────────────────────────────────── */

const EVERY_LANE = "all";
const KEEP_SPREAD = "keep";

const freshBulk = (lines: readonly BaselineLine[]): BulkDatesForm => ({
  lane: EVERY_LANE,
  // A new draft has lines to date; one already dated is being moved.
  onlyUndated: lines.some((line) => !line.plannedStartDate || !line.plannedEndDate),
  start: "",
  end: "",
  curveShape: "",
});

export function BaselineBulkDatesDialog({
  open,
  lines,
  onOpenChange,
  onApply,
}: {
  open: boolean;
  lines: readonly BaselineLine[];
  onOpenChange: (open: boolean) => void;
  onApply: (form: BulkDatesForm) => void;
}) {
  const [form, setForm] = useState<BulkDatesForm>(() => freshBulk(lines));
  const [isChecked, setIsChecked] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(freshBulk(lines));
      setIsChecked(false);
    }
  }

  const type = (change: Partial<BulkDatesForm>) => setForm((state) => ({ ...state, ...change }));
  const errors = validateBulkDates(form, lines);
  const shown = isChecked ? errors : {};
  const reached = lines.filter((line) => bulkDatesFor(line, form));
  const monthly = form.curveShape ? 0 : reached.filter((line) => line.curveShape === "manual").length;
  const lanes = EXECUTION_LANES.filter((lane) => lines.some((line) => (line.lane ?? "supply") === lane));

  const apply = () => {
    setIsChecked(true);
    if (Object.keys(errors).length) {
      document.getElementById(errors.start ? "bulk-start" : errors.end ? "bulk-end" : "bulk-lane")?.focus();
      return;
    }
    onApply(form);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={PM_DIALOG.content} minimisable={false}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Set dates for many lines</DialogTitle>
          <DialogDescription>A box left blank keeps what each line has.</DialogDescription>
        </DialogHeader>

        <div className={cn(PM_DIALOG.body, "space-y-4")}>
          <FieldFrame id="bulk-lane" label="Which lines" error={shown.lines}>
            {({ describedBy }) => (
              <Select value={form.lane} onValueChange={(lane) => type({ lane: lane as BulkDatesForm["lane"] })}>
                <SelectTrigger id="bulk-lane" className="text-left" aria-describedby={describedBy}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY_LANE}>Every line</SelectItem>
                  {lanes.map((lane) => (
                    <SelectItem key={lane} value={lane}>
                      {LANE_LABELS[lane]} lines
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldFrame>
          <div className="flex min-h-9 items-center gap-2.5">
            <Checkbox
              id="bulk-undated"
              checked={form.onlyUndated}
              onCheckedChange={(checked) => type({ onlyUndated: checked === true })}
            />
            <Label htmlFor="bulk-undated" className="font-normal">
              Only the ones with a date missing
            </Label>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FieldFrame id="bulk-start" label="Planned start" error={shown.start}>
              {({ describedBy }) => (
                <Input
                  id="bulk-start"
                  type="date"
                  value={form.start}
                  onChange={(event) => type({ start: event.target.value })}
                  aria-describedby={describedBy}
                  aria-invalid={Boolean(shown.start) || undefined}
                  className={cn(shown.start && INVALID)}
                />
              )}
            </FieldFrame>
            <FieldFrame id="bulk-end" label="Planned finish" error={shown.end}>
              {({ describedBy }) => (
                <Input
                  id="bulk-end"
                  type="date"
                  value={form.end}
                  min={form.start || undefined}
                  onChange={(event) => type({ end: event.target.value })}
                  aria-describedby={describedBy}
                  aria-invalid={Boolean(shown.end) || undefined}
                  className={cn(shown.end && INVALID)}
                />
              )}
            </FieldFrame>
          </div>
          <FieldFrame id="bulk-spread" label="Spread" help={SPREAD_HELP}>
            {() => (
              <Select
                value={form.curveShape || KEEP_SPREAD}
                onValueChange={(shape) => type({ curveShape: shape === KEEP_SPREAD ? "" : (shape as CurveShape) })}
              >
                <SelectTrigger id="bulk-spread" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP_SPREAD}>Keep each line’s own</SelectItem>
                  <SelectItem value="linear">{curveShapeLabels.linear}</SelectItem>
                  <SelectItem value="sCurve">{curveShapeLabels.sCurve}</SelectItem>
                </SelectContent>
              </Select>
            )}
          </FieldFrame>
          <p role="status" className="text-sm text-muted-foreground">
            {reached.length === 1 ? "1 line" : `${reached.length.toLocaleString("en-IN")} lines`} will be set, worth{" "}
            {formatINRCompact(reached.reduce((sum, line) => sum + line.budgetValue, 0))}.
          </p>
          {monthly && (form.start || form.end) ? (
            <p className="text-sm text-amber-700">
              {monthly === 1 ? "1 of them is" : `${monthly} of them are`} planned month by month, and will keep{" "}
              {monthly === 1 ? "its" : "their"} figures only for months inside the new dates.
            </p>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={apply}>
            Set {reached.length === 1 ? "1 line" : `${reached.length.toLocaleString("en-IN")} lines`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
