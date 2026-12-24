"use client";

/**
 * What the project has spent: the register of costs recorded so far, and the form that records a
 * month — one amount for each scope, with a note of where it came from. A scope left blank is not
 * recorded, which is not the same as nothing spent, and every figure made from it says so.
 */

import { useMemo, useState } from "react";
import { IndianRupee, Loader2, Pencil } from "lucide-react";
import { SaveFailure, failureMessage, formatWhen, rupees } from "@/components/project-management/controls/baseline-frame";
import type { EarnedValueData } from "@/components/project-management/controls/earned-value-data";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import { formatDay } from "@/components/project-management/controls/controls-ui";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import {
  PM_DIALOG,
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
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
import { useToast } from "@/hooks/use-toast";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import { formatPeriodKey, isPeriodKey, periodKeyOf } from "@/lib/project-control-baseline";
import {
  LANE_LABELS,
  costMonthChanges,
  costMonthInput,
  costRows,
  parseAmount,
  suggestCostPeriod,
  typedAmount,
  validateCostMonth,
  type ActualCost,
  type CostLaneInput,
  type CostMonthErrors,
  type CostMonthInput,
} from "@/lib/project-control-cost";
import { canSnapshotPeriod, needsSnapshot, type EvmSnapshotDraft } from "@/lib/project-control-earned-value";
import { actualCostSheet } from "@/lib/project-control-export";
import { EXECUTION_LANES, type ExecutionLane } from "@/lib/project-control-progress";
import { cn } from "@/lib/utils";

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

const NO_FILTERS: { search: string; lane: ExecutionLane | "all" } = { search: "", lane: "all" };

export function CostRegister({
  data: { project, rights, costs },
  onRecord,
}: {
  data: EarnedValueData;
  /** Opens the form, at a month or at the one most likely wanted. */
  onRecord: (periodKey?: string) => void;
}) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const rows = useMemo(() => costRows(costs, filters), [costs, filters]);
  const paging = usePaging(rows);
  const isFiltered = filters.search !== "" || filters.lane !== "all";

  const columns: Array<PmListColumn<ActualCost>> = [
    {
      header: "Month",
      cell: (cost) => <span className="font-medium">{formatPeriodKey(cost.periodKey)}</span>,
      mobile: "title",
      className: "whitespace-nowrap",
    },
    { header: "Scope", cell: (cost) => <span className="text-[13px]">{LANE_LABELS[cost.lane]}</span>, mobile: "aside" },
    {
      header: "Cost (₹)",
      cell: (cost) => <span className="font-semibold">{rupees(cost.amount)}</span>,
      align: "right",
      className: "whitespace-nowrap tabular-nums",
    },
    {
      header: "Note",
      cell: (cost) => (
        // In full on a phone, where nothing can be hovered over.
        <span
          className="block whitespace-normal break-words sm:max-w-[24rem] sm:truncate"
          title={cost.note || undefined}
        >
          {cost.note || "—"}
        </span>
      ),
    },
    { header: "Recorded by", cell: (cost) => cost.updatedByName || "—" },
    { header: "Recorded on", cell: (cost) => formatWhen(cost.updatedAt), className: "whitespace-nowrap" },
    ...(rights.recordCost
      ? [
          {
            header: "Actions",
            cell: (cost: ActualCost) => (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-9"
                aria-label={`Edit the cost of ${formatPeriodKey(cost.periodKey)}`}
                onClick={() => onRecord(cost.periodKey)}
              >
                <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Edit
              </Button>
            ),
            align: "right" as const,
            mobile: "footer" as const,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3">
      {costs.length ? (
        <FilterBar
          search={{
            value: filters.search,
            onChange: (search) => setFilters((state) => ({ ...state, search })),
            placeholder: "Search month, note or person",
          }}
          activeCount={filters.lane !== "all" ? 1 : 0}
          onClear={() => setFilters(NO_FILTERS)}
          summary={
            isFiltered ? `${rows.length.toLocaleString("en-IN")} of ${costs.length.toLocaleString("en-IN")} entries` : undefined
          }
          actions={
            <PmExportButton
              filename={`${project?.name ?? ""} actual cost`}
              sheetName="Actual cost"
              disabled={!rows.length}
              build={() => {
                const { columns: sheetColumns, rows: sheetRows } = actualCostSheet(rows);
                return { columns: sheetColumns, rows: sheetRows };
              }}
            />
          }
        >
          <Select
            value={filters.lane}
            onValueChange={(lane) => setFilters((state) => ({ ...state, lane: lane as ExecutionLane | "all" }))}
          >
            <SelectTrigger aria-label="Scope" className="text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Every scope</SelectItem>
              {EXECUTION_LANES.map((lane) => (
                <SelectItem key={lane} value={lane}>
                  {LANE_LABELS[lane]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>
      ) : null}
      <PmDataList<ActualCost>
        rows={paging.rows}
        columns={columns}
        dense
        empty={
          costs.length ? (
            <PmEmptyState
              icon={IndianRupee}
              title="No cost matches"
              description="Change the search or the scope to see the others."
              action={
                <Button type="button" variant="outline" onClick={() => setFilters(NO_FILTERS)}>
                  Clear
                </Button>
              }
            />
          ) : (
            <PmEmptyState
              icon={IndianRupee}
              title="No actual cost recorded for this project"
              description="Nothing else in the app adds up to a project’s cost, so it is entered here once a month. Until it is, cost variance, the cost index and the forecast cannot be worked out."
              action={
                rights.recordCost ? (
                  <Button type="button" onClick={() => onRecord()}>
                    Record cost
                  </Button>
                ) : undefined
              }
            />
          )
        }
        foot={
          <PmTableFoot
            left={rows.length === 1 ? "1 entry" : `${rows.length.toLocaleString("en-IN")} entries`}
            right={`Total ${formatINR(rows.reduce((sum, cost) => sum + cost.amount, 0))}`}
          />
        }
      />
      <Pager {...paging.pager} />
    </div>
  );
}

/* ── Recording a month ──────────────────────────────────────────────────────────────────────── */

interface CostMonthDialogProps {
  open: boolean;
  /** The month to open at; the one most likely wanted when left out. */
  periodKey?: string;
  data: EarnedValueData;
  today: string;
  /** Today's figures, ready to be kept as a month's; `null` when there is nothing to keep. */
  snapshotFor: (periodKey: string) => EvmSnapshotDraft | null;
  onOpenChange: (open: boolean) => void;
}

export function CostMonthDialog({ open, onOpenChange, ...props }: CostMonthDialogProps) {
  // A form of its own for each opening, so nothing typed for the last month is left in it.
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening((count) => count + 1);
  }
  const [isSaving, setIsSaving] = useState(false);
  const [isTouched, setIsTouched] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  useUnsavedGuard(open && isTouched && !isSaving);

  const close = () => {
    setIsTouched(false);
    onOpenChange(false);
  };
  const askToClose = () => {
    if (isSaving) return;
    if (isTouched) setIsAsking(true);
    else close();
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : askToClose())}>
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} minimisable={false}>
          <CostMonthForm
            key={opening}
            {...props}
            isSaving={isSaving}
            onSaving={setIsSaving}
            onTouched={setIsTouched}
            onCancel={askToClose}
            onSaved={close}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Close without saving?"
        description="What you have entered for this month will be lost."
        confirmLabel="Close"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
      />
    </>
  );
}

type Typed = Partial<Record<ExecutionLane, Partial<CostLaneInput>>>;

const fieldId = (lane: ExecutionLane, part: keyof CostLaneInput): string => `cost-${lane}-${part}`;

function CostMonthForm({
  periodKey: askedPeriod,
  data: { costs, snapshots, recordMonth },
  today,
  snapshotFor,
  isSaving,
  onSaving,
  onTouched,
  onCancel,
  onSaved,
}: Omit<CostMonthDialogProps, "open" | "onOpenChange"> & {
  isSaving: boolean;
  onSaving: (isSaving: boolean) => void;
  onTouched: (isTouched: boolean) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [periodKey, setPeriodKey] = useState(() => askedPeriod ?? suggestCostPeriod(costs, today));
  /** Only what the person has typed: a box nobody has touched shows what is recorded for the month. */
  const [typed, setTyped] = useState<Typed>({});
  /** `null` until the box is ticked or cleared by hand. */
  const [choice, setChoice] = useState<boolean | null>(null);
  const [isChecked, setIsChecked] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [failure, setFailure] = useState("");

  const recorded = costMonthInput(costs, periodKey);
  const laneInput = (lane: ExecutionLane): CostLaneInput => ({ ...recorded.lanes[lane], ...typed[lane] });
  const input: CostMonthInput = {
    periodKey,
    lanes: { supply: laneInput("supply"), civil: laneInput("civil"), erection: laneInput("erection") },
  };
  const changes = isPeriodKey(periodKey) ? costMonthChanges(input, costs) : [];

  const month = isPeriodKey(periodKey) ? formatPeriodKey(periodKey) : "";
  const canSave = isPeriodKey(periodKey) && canSnapshotPeriod(periodKey, today);
  const snapshot = canSave ? snapshotFor(periodKey) : null;
  const saved = snapshots.find((entry) => entry.periodKey === periodKey);
  const wantsSnapshot = snapshot !== null && (choice ?? needsSnapshot(periodKey, snapshots, today));

  const found = validateCostMonth(input, costs, today);
  // With the month's figures to save, there is something to do even where no cost has changed.
  const { lanes: nothingToSave, ...wrong } = found;
  const errors: CostMonthErrors = wantsSnapshot ? wrong : { ...wrong, ...(nothingToSave ? { lanes: nothingToSave } : {}) };
  const shown: CostMonthErrors = isChecked ? errors : {};

  const type = (lane: ExecutionLane, change: Partial<CostLaneInput>) => {
    setTyped((state) => ({ ...state, [lane]: { ...state[lane], ...change } }));
    setFailure("");
    onTouched(true);
  };

  const removed = changes.filter((change) => change.amount === null);
  const consequences = [
    ...removed.map(({ lane }) => {
      const cost = costs.find((entry) => entry.periodKey === periodKey && entry.lane === lane);
      return `The ${LANE_LABELS[lane].toLowerCase()} cost of ${month}, ${formatINR(cost?.amount ?? 0)}, is taken out.`;
    }),
    ...(wantsSnapshot && saved && snapshot
      ? [
          `The figures saved for ${month} on ${formatDay(saved.asOfDate)}, with ${formatINRCompact(saved.ev)} earned, are replaced by today’s, with ${formatINRCompact(snapshot.ev)} earned.`,
        ]
      : []),
  ];

  const save = async () => {
    onSaving(true);
    setFailure("");
    try {
      await recordMonth({
        ...(changes.length ? { costs: input } : {}),
        ...(wantsSnapshot && snapshot ? { snapshot } : {}),
      });
      toast({
        title: changes.length ? "Cost recorded" : "Month saved",
        description: wantsSnapshot
          ? changes.length
            ? `${month} is saved with its figures.`
            : `The figures of ${month} are saved.`
          : `${month} is saved.`,
      });
      onSaved();
    } catch (error) {
      setFailure(failureMessage(error));
    } finally {
      onSaving(false);
    }
  };

  const submit = () => {
    setIsChecked(true);
    const wrongLane = EXECUTION_LANES.find((lane) => errors[lane]);
    const target = errors.periodKey ? "cost-month" : fieldId(wrongLane ?? "supply", "amount");
    if (Object.keys(errors).length) document.getElementById(target)?.focus();
    else if (consequences.length) setIsConfirming(true);
    else void save();
  };

  return (
    <>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle>Record cost</DialogTitle>
        <DialogDescription>What was spent in one month. Leave a scope blank when its cost is not known.</DialogDescription>
      </DialogHeader>

      <div className={cn(PM_DIALOG.bodyScroll, "space-y-4 sm:pb-1")}>
        <FieldFrame id="cost-month" label="Month" required error={shown.periodKey}>
          {({ describedBy }) => (
            <Input
              id="cost-month"
              type="month"
              value={periodKey}
              max={periodKeyOf(today)}
              disabled={isSaving}
              onChange={(event) => {
                setPeriodKey(event.target.value);
                setChoice(null);
                setFailure("");
              }}
              aria-required="true"
              aria-describedby={describedBy}
              aria-invalid={Boolean(shown.periodKey) || undefined}
              className={cn("sm:max-w-[14rem]", shown.periodKey && "border-rose-500 focus-visible:ring-rose-500")}
            />
          )}
        </FieldFrame>

        {EXECUTION_LANES.map((lane) => {
          const cost = costs.find((entry) => entry.periodKey === periodKey && entry.lane === lane);
          const { amount, note } = input.lanes[lane];
          return (
            <fieldset key={lane} className="min-w-0 rounded-xl border border-border/60 px-3 pb-3 pt-1">
              <legend className="px-1 text-[13px] font-semibold">{LANE_LABELS[lane]}</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
                <FieldFrame
                  id={fieldId(lane, "amount")}
                  label="Cost (₹)"
                  error={shown[lane]}
                  note={
                    cost
                      ? `${formatINR(cost.amount)} is recorded${cost.updatedByName ? `, by ${cost.updatedByName}` : ""}.`
                      : undefined
                  }
                >
                  {({ describedBy }) => (
                    <Input
                      id={fieldId(lane, "amount")}
                      inputMode="decimal"
                      autoComplete="off"
                      value={amount}
                      disabled={isSaving}
                      onChange={(event) => type(lane, { amount: event.target.value })}
                      onBlur={() => {
                        const value = parseAmount(amount);
                        if (value && typed[lane]?.amount !== undefined) type(lane, { amount: typedAmount(value) });
                      }}
                      aria-describedby={describedBy}
                      aria-invalid={Boolean(shown[lane]) || undefined}
                      className={cn("text-right tabular-nums", shown[lane] && "border-rose-500 focus-visible:ring-rose-500")}
                    />
                  )}
                </FieldFrame>
                <FieldFrame id={fieldId(lane, "note")} label="Note">
                  {() => (
                    <Input
                      id={fieldId(lane, "note")}
                      value={note}
                      maxLength={300}
                      disabled={isSaving}
                      placeholder="Where the figure comes from"
                      onChange={(event) => type(lane, { note: event.target.value })}
                    />
                  )}
                </FieldFrame>
              </div>
            </fieldset>
          );
        })}
        {shown.lanes ? (
          <p role="alert" className="text-sm font-medium text-rose-700">
            {shown.lanes}
          </p>
        ) : null}

        {snapshot ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/40 p-3">
            <Checkbox
              id="cost-snapshot"
              className="mt-0.5"
              checked={wantsSnapshot}
              disabled={isSaving}
              onCheckedChange={(checked) => setChoice(checked === true)}
            />
            <Label htmlFor="cost-snapshot" className="min-w-0 space-y-1 font-normal leading-snug">
              <span className="block font-medium">
                {saved ? `Replace the figures saved for ${month}` : `Also save the figures of ${month}`}
              </span>
              <span className="block text-xs text-muted-foreground">
                Planned {formatINRCompact(snapshot.pv)} and earned {formatINRCompact(snapshot.ev)}, as they stand today.
                {saved ? ` Saved on ${formatDay(saved.asOfDate)}: earned ${formatINRCompact(saved.ev)}.` : " They cannot be worked out for this month later on."}
              </span>
            </Label>
          </div>
        ) : month && !canSave && !saved && periodKey < periodKeyOf(today) ? (
          <p className="text-xs text-muted-foreground">
            The earned value of {month} was not saved in time: the registers only say what is done today.
          </p>
        ) : null}
        <SaveFailure message={failure} />
      </div>

      <DialogFooter className={PM_DIALOG.footer}>
        <Button type="button" variant="outline" disabled={isSaving} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" disabled={isSaving} onClick={submit}>
          {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {isSaving ? "Saving" : "Save"}
        </Button>
      </DialogFooter>

      <ConfirmDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={removed.length ? "Take out what was recorded?" : "Replace the saved figures?"}
        description={consequences.join(" ")}
        confirmLabel={removed.length ? "Take it out and save" : "Replace"}
        destructive
        onConfirm={save}
      />
    </>
  );
}
