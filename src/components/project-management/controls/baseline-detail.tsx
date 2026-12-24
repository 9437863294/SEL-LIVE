"use client";

/**
 * One baseline. A draft is planned here: its lines are budgeted and dated, the curve and the total
 * follow at once, and what still stands in the way of approving it is listed. Any other baseline is
 * shown as it was approved, with a copy into a new draft as the way to plan again.
 *
 * The page gives it a key of its id. A newer revision of the same baseline — saved from here, or
 * approved — takes the place of what was being edited, and the table keeps its filters.
 */

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  CalendarRange,
  CheckCircle2,
  Copy,
  Download,
  GitCompareArrows,
  Layers,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Undo2,
} from "lucide-react";
import { PlannedCurveCard } from "@/components/project-management/controls/baseline-curve-chart";
import type { BaselineData, BaselineFields } from "@/components/project-management/controls/baseline-data";
import {
  BaselineApproveDialog,
  BaselineRefreshDialog,
} from "@/components/project-management/controls/baseline-draft-dialogs";
import {
  BaselineStatusBadge,
  FIGURES,
  PLAN_CARD,
  PlanMenu,
  PlanNotes,
  PlanPage,
  PlanStat,
  PlanStrip,
  SaveFailure,
  failureMessage,
  formatWhen,
  rupees,
  type PlanMenuItem,
} from "@/components/project-management/controls/baseline-frame";
import { PlanLeaveGuard } from "@/components/project-management/controls/baseline-leave-guard";
import {
  BaselineBulkDatesDialog,
  BaselineLineDialog,
} from "@/components/project-management/controls/baseline-line-dialogs";
import { KIND_HELP } from "@/components/project-management/controls/baseline-new-dialog";
import { controlsHref, formatDay } from "@/components/project-management/controls/controls-ui";
import { FieldFrame } from "@/components/project-management/controls/record-fields";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BASELINE_TYPES,
  baselineFindings,
  baselineValueBasisLabels,
  baselineWindow,
  canDeleteBaseline,
  compareBaselines,
  computeBaselinePlannedValue,
  curveShapeLabels,
  resolveActiveBaseline,
  type BaselineLine,
  type BaselineType,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import {
  BASELINE_TYPE_NAMES,
  LINE_SORTS,
  MAX_BASELINE_LABEL,
  NO_LINE_FILTERS,
  applyBulkDates,
  baselineLineRows,
  changeLine,
  validateBaselineLabel,
  type BaselineLineRow,
  type LineFilters,
  type LineSort,
} from "@/lib/project-control-baseline-form";
import { LANE_LABELS } from "@/lib/project-control-cost";
import { baselineSheets, exportFileName } from "@/lib/project-control-export";
import { EXECUTION_LANES } from "@/lib/project-control-progress";
import { exportWorkbook } from "@/lib/report-excel";
import { cn } from "@/lib/utils";

const fieldsOf = (baseline: ProjectBaseline): BaselineFields => ({
  label: baseline.label,
  type: baseline.type,
  note: baseline.note ?? "",
  lines: baseline.lines,
});

const daysLater = (days: number): string =>
  days === 0
    ? "as in the plan in force"
    : `${Math.abs(days).toLocaleString("en-IN")} ${Math.abs(days) === 1 ? "day" : "days"} ${days > 0 ? "later" : "earlier"} than the plan in force`;

const moneyMore = (amount: number): string =>
  amount === 0
    ? "as in the plan in force"
    : `${formatINRCompact(Math.abs(amount))} ${amount > 0 ? "more" : "less"} than the plan in force`;

type Asking = "approve" | "delete" | "discard" | "leave" | "refresh" | "dates" | null;

export function BaselineDetail({
  baseline: latest,
  data,
  today,
  onCopy,
  onDeleted,
}: {
  baseline: ProjectBaseline;
  data: BaselineData;
  today: string;
  /** Opens a new draft made from this baseline. */
  onCopy: (baseline: ProjectBaseline) => void;
  onDeleted: (id: string) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { project, rights, baselines, saveBaseline, deleteBaseline } = data;
  const mappingId = project?.mappingId ?? "";
  const listHref = controlsHref("baseline", mappingId);

  /** The copy the changes below were made to. */
  const [baseline, setBaseline] = useState(latest);
  const [fields, setFields] = useState<BaselineFields>(() => fieldsOf(latest));
  const [filters, setFilters] = useState<LineFilters>(NO_LINE_FILTERS);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  /** What the person was about to do when unsaved changes stopped them. */
  const pending = useRef<() => void>(() => undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  if (latest.revision !== baseline.revision) {
    setBaseline(latest);
    setFields(fieldsOf(latest));
  }

  const active = resolveActiveBaseline(baselines);
  const isActive = active?.id === baseline.id;
  const isDraft = baseline.status === "Draft";
  const isEditable = isDraft && rights.create;
  const { lines } = fields;
  const basis = baseline.valueBasis ?? "budget";

  const isDirty =
    isEditable &&
    (fields.label !== baseline.label ||
      fields.type !== baseline.type ||
      fields.note !== (baseline.note ?? "") ||
      lines !== baseline.lines);

  /* The date it is in force from is asked for when it is approved; until then it is not a gap. */
  const findings = useMemo(
    () => (isDraft ? baselineFindings({ ...baseline, ...fields, effectiveFrom: baseline.effectiveFrom ?? today }, today) : []),
    [baseline, fields, isDraft, today],
  );
  const blocking = findings.filter((finding) => finding.blocks);
  const planned = useMemo(() => computeBaselinePlannedValue(lines, today), [lines, today]);
  const { startDate, endDate } = baselineWindow(lines);
  const against = active && !isActive ? active : null;
  const drift = useMemo(() => (against ? compareBaselines(against, { lines }) : null), [against, lines]);
  const boqValue = lines.reduce((sum, line) => sum + (line.boqValue ?? 0), 0);

  const rows = useMemo(() => baselineLineRows(lines, findings, filters), [filters, findings, lines]);
  const paging = usePaging(rows);
  const position = rows.findIndex((row) => row.id === openLine);
  const lanes = EXECUTION_LANES.filter((lane) => lines.some((line) => (line.lane ?? "supply") === lane));

  const change = (next: Partial<BaselineFields>) => {
    setFields((state) => ({ ...state, ...next }));
    setFailure("");
  };
  /** The very same list means that nothing was changed, so there is nothing to save. */
  const changeLines = (next: readonly BaselineLine[]) => {
    if (next !== lines) change({ lines: [...next] });
  };
  const filter = (next: Partial<LineFilters>) => setFilters((state) => ({ ...state, ...next }));
  const showLines = (show: LineFilters["show"]) => {
    setFilters({ ...NO_LINE_FILTERS, show });
    document.getElementById("baseline-lines")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const save = async () => {
    if (isSaving) return;
    const labelProblem = validateBaselineLabel(
      fields.label,
      baselines.filter((entry) => entry.id !== baseline.id),
    );
    if (labelProblem) {
      document.getElementById("baseline-label")?.focus();
      setFailure(labelProblem);
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      await saveBaseline(baseline, fields);
      toast({ title: "Draft saved" });
    } catch (error) {
      setFailure(failureMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const exportIt = async () => {
    try {
      await exportWorkbook(
        exportFileName(project?.name ?? "", fields.label || "Baseline"),
        baselineSheets({ lines }),
      );
    } catch (error) {
      console.error("Baseline export failed:", error);
      toast({ title: "The file could not be made", description: "Please try again.", variant: "destructive" });
    }
  };

  /** Does what would lose the changes, once the person has agreed to that. Links ask for themselves. */
  const leave = (next: () => void) => {
    if (!isDirty) {
      next();
      return;
    }
    pending.current = next;
    setAsking("leave");
  };
  /** A copy is made of what is saved, so what is not goes first. */
  const copy = () => {
    if (isDirty) change(fieldsOf(baseline));
    onCopy(baseline);
  };

  const askToApprove = () => {
    if (!blocking.length) {
      setAsking("approve");
      return;
    }
    const list = document.getElementById("baseline-findings");
    list?.scrollIntoView({ behavior: "smooth", block: "center" });
    list?.focus({ preventScroll: true });
  };

  const menu: PlanMenuItem[] = [
    ...(isEditable
      ? [
          { key: "dates", label: "Set dates for many lines", icon: CalendarRange, onSelect: () => setAsking("dates") },
          { key: "refresh", label: "Bring up to date with the BOQ", icon: RefreshCw, onSelect: () => setAsking("refresh") },
        ]
      : []),
    ...(rights.create && isDraft
      ? [{ key: "copy", label: "Copy into a new draft", icon: Copy, onSelect: () => leave(copy) }]
      : []),
    ...(baselines.length > 1
      ? [
          {
            key: "compare",
            label: "Compare with another",
            icon: GitCompareArrows,
            onSelect: () =>
              leave(() =>
                router.push(
                  controlsHref("baseline", mappingId, {
                    compare: (against ?? baselines.find((entry) => entry.id !== baseline.id))?.id ?? null,
                    with: baseline.id,
                  }),
                ),
              ),
          },
        ]
      : []),
    { key: "export", label: "Export to Excel", icon: Download, onSelect: () => void exportIt() },
    ...(rights.delete && canDeleteBaseline(baseline, baselines)
      ? [
          {
            key: "delete",
            label: isDraft ? "Delete this draft" : "Delete this baseline",
            icon: Trash2,
            onSelect: () => setAsking("delete"),
            isDangerous: true,
          },
        ]
      : []),
  ];

  const actions = (
    <>
      {isDirty ? (
        <>
          <Button type="button" variant="outline" disabled={isSaving} onClick={() => setAsking("discard")}>
            <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
            Discard
          </Button>
          <Button type="button" disabled={isSaving} onClick={() => void save()}>
            {isSaving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {isSaving ? "Saving" : "Save draft"}
          </Button>
        </>
      ) : isDraft ? (
        rights.approve ? (
          <Button type="button" onClick={askToApprove}>
            <BadgeCheck className="mr-2 h-4 w-4" aria-hidden="true" />
            Approve
          </Button>
        ) : null
      ) : rights.create ? (
        <Button type="button" onClick={() => onCopy(baseline)}>
          <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
          Plan again from this
        </Button>
      ) : null}
      <PlanMenu items={menu} />
    </>
  );

  const columns: Array<PmListColumn<BaselineLineRow>> = [
    { header: "Scope", cell: ({ line }) => line.scope || "No scope", className: "whitespace-nowrap" },
    {
      header: "Category",
      cell: ({ line }) => <span className="font-medium">{line.category || "No category"}</span>,
      mobile: "title",
      className: "min-w-[12rem]",
    },
    { header: "BOQ lines", cell: ({ line }) => line.itemCount?.toLocaleString("en-IN") ?? "—", align: "right", className: FIGURES },
    {
      header: "BOQ value (₹)",
      cell: ({ line }) => (line.boqValue === undefined ? "—" : rupees(line.boqValue)),
      align: "right",
      className: FIGURES,
    },
    {
      header: "Budget (₹)",
      cell: ({ line }) =>
        line.budgetValue > 0 ? (
          <span className="font-semibold">{rupees(line.budgetValue)}</span>
        ) : (
          <Missing />
        ),
      align: "right",
      className: FIGURES,
    },
    { header: "Share (%)", cell: ({ share }) => share.toFixed(2), align: "right", className: FIGURES },
    {
      header: "Planned start",
      cell: ({ line }) => (line.plannedStartDate ? formatDay(line.plannedStartDate) : <Missing />),
      className: "whitespace-nowrap",
    },
    {
      header: "Planned finish",
      cell: ({ line, findings: found }) =>
        !line.plannedEndDate ? (
          <Missing />
        ) : (
          <span
            className={cn(found.includes("reversed") && "font-medium text-rose-700")}
            title={found.includes("reversed") ? "Before the planned start" : undefined}
          >
            {formatDay(line.plannedEndDate)}
          </span>
        ),
      className: "whitespace-nowrap",
    },
    {
      header: "Spread",
      cell: ({ line, findings: found }) => (
        <span className={cn(found.includes("months") && "font-medium text-rose-700")}>
          {curveShapeLabels[line.curveShape]}
        </span>
      ),
      className: "whitespace-nowrap",
    },
    ...(isEditable
      ? [
          {
            header: "Actions",
            cell: ({ id, line }: BaselineLineRow) => (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-9"
                aria-label={`Plan ${line.label || line.controlAccountId}`}
                onClick={() => setOpenLine(id)}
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

  const isFiltered = filters.search !== "" || filters.lane !== "all" || filters.show !== "all";
  const shownBudget = rows.reduce((sum, row) => sum + row.line.budgetValue, 0);

  return (
    <PlanPage
      title={baseline.label || baseline.type}
      icon={Layers}
      project={project}
      parents={[{ label: "Baseline", href: listHref }]}
      badge={<BaselineStatusBadge baseline={baseline} isActive={isActive} />}
      actions={actions}
    >
      <SaveFailure message={failure} />
      {isDirty ? (
        <p role="status" className="text-sm font-medium text-amber-700">
          You have changes that are not saved yet. {rights.approve ? "Save the draft before approving it." : ""}
        </p>
      ) : null}

      <PlanStrip label="Figures of this baseline" className="sm:grid-cols-3 2xl:grid-cols-6">
        <PlanStat
          name="Total budget"
          about="Everything in the plan added up. It is the budget the whole project is measured against."
          value={formatINRCompact(planned.bac)}
          title={formatINR(planned.bac)}
          note={drift ? moneyMore(drift.toTotal - drift.fromTotal) : `at ${baselineValueBasisLabels[basis].toLowerCase()}`}
        />
        <PlanStat
          name="BOQ value"
          about={`What the same lines came to in the BOQ, at ${baselineValueBasisLabels[basis].toLowerCase()}, when they were last read from it.`}
          value={formatINRCompact(boqValue)}
          title={formatINR(boqValue)}
          note={
            boqValue === planned.bac
              ? "the same as the budget"
              : `the budget is ${formatINRCompact(Math.abs(planned.bac - boqValue))} ${planned.bac > boqValue ? "more" : "less"}`
          }
        />
        <PlanStat
          name="Planned start"
          value={startDate ? formatDay(startDate) : undefined}
          note={startDate ? "the first line to start" : "no line has a start yet"}
        />
        <PlanStat
          name="Planned finish"
          value={endDate ? formatDay(endDate) : undefined}
          note={
            !endDate
              ? "no line has a finish yet"
              : drift?.finishShiftDays !== undefined
                ? daysLater(drift.finishShiftDays)
                : "the last line to finish"
          }
        />
        <PlanStat
          name="Planned by today"
          about="How much of the budget should be done by today if everything goes to this plan."
          value={`${planned.plannedPct.toFixed(2)}%`}
          note={formatINRCompact(planned.pv)}
        />
        {isDraft ? (
          <PlanStat
            name="Lines"
            value={lines.length.toLocaleString("en-IN")}
            note={
              findings.length
                ? `${new Set(findings.flatMap((finding) => finding.lineIds)).size.toLocaleString("en-IN")} to look at`
                : "all budgeted and dated"
            }
            tone={blocking.length ? "watch" : "good"}
          />
        ) : (
          <PlanStat
            name={baseline.type === "Tender" ? "Priced on" : "In force from"}
            value={baseline.effectiveFrom ? formatDay(baseline.effectiveFrom) : undefined}
            note={
              baseline.supersededOn
                ? `until ${formatDay(baseline.supersededOn)}`
                : baseline.approvedByName
                  ? `approved by ${baseline.approvedByName}`
                  : undefined
            }
          />
        )}
      </PlanStrip>

      {isDraft ? (
        <div id="baseline-findings" tabIndex={-1} className="rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {findings.length ? (
            <PlanNotes
              title={blocking.length ? "Before it can be approved" : "Worth checking"}
              notes={findings.map((finding) => ({
                key: finding.key,
                tone: finding.blocks ? "warning" : "info",
                title: finding.title,
                detail: finding.detail,
                action: finding.lineIds.length ? (
                  <span className="flex flex-wrap gap-2">
                    {finding.key === "dates" && isEditable ? (
                      <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => setAsking("dates")}>
                        Set dates
                      </Button>
                    ) : null}
                    <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => showLines(finding.key)}>
                      Show {finding.lineIds.length === 1 ? "it" : "them"}
                    </Button>
                  </span>
                ) : undefined,
              }))}
            />
          ) : (
            <p className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Every line has a budget and its dates.{" "}
                {rights.approve
                  ? "It can be approved."
                  : "It can be approved by somebody who has the right to."}
              </span>
            </p>
          )}
        </div>
      ) : null}

      {isEditable ? (
        <section aria-label="About this baseline" className={PLAN_CARD}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FieldFrame id="baseline-label" label="Name" required error={fields.label.trim() ? undefined : "Give this baseline a name."}>
              {({ describedBy }) => (
                <Input
                  id="baseline-label"
                  value={fields.label}
                  maxLength={MAX_BASELINE_LABEL}
                  disabled={isSaving}
                  onChange={(event) => change({ label: event.target.value })}
                  aria-required="true"
                  aria-describedby={describedBy}
                  aria-invalid={!fields.label.trim() || undefined}
                />
              )}
            </FieldFrame>
            <FieldFrame id="baseline-type" label="Kind" help={KIND_HELP}>
              {() => (
                <Select
                  value={fields.type}
                  onValueChange={(type) => change({ type: type as BaselineType })}
                  disabled={isSaving}
                >
                  <SelectTrigger id="baseline-type" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BASELINE_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {BASELINE_TYPE_NAMES[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FieldFrame>
            <FieldFrame id="baseline-note" label="Note" className="sm:col-span-2">
              {() => (
                <Textarea
                  id="baseline-note"
                  rows={2}
                  value={fields.note}
                  maxLength={1000}
                  disabled={isSaving}
                  placeholder="Why this plan is being made"
                  onChange={(event) => change({ note: event.target.value })}
                />
              )}
            </FieldFrame>
          </div>
        </section>
      ) : null}

      <PlannedCurveCard
        lines={lines}
        label={fields.label || baseline.type}
        other={against ? { label: `${against.label || against.type}, in force`, lines: against.lines } : null}
        today={today}
      />

      <section id="baseline-lines" aria-label="Lines" className="scroll-mt-32 space-y-3">
        <FilterBar
          search={{
            value: filters.search,
            onChange: (search) => filter({ search }),
            placeholder: "Search scope or category",
          }}
          activeCount={(filters.lane !== "all" ? 1 : 0) + (filters.show !== "all" ? 1 : 0)}
          onClear={() => setFilters((state) => ({ ...NO_LINE_FILTERS, sort: state.sort }))}
          summary={isFiltered ? `${rows.length.toLocaleString("en-IN")} of ${lines.length.toLocaleString("en-IN")} lines` : undefined}
        >
          <Select value={filters.lane} onValueChange={(lane) => filter({ lane: lane as LineFilters["lane"] })}>
            <SelectTrigger aria-label="Measured as" className="text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Supply, civil and erection</SelectItem>
              {lanes.map((lane) => (
                <SelectItem key={lane} value={lane}>
                  {LANE_LABELS[lane]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isDraft && (findings.length || filters.show !== "all") ? (
            <Select value={filters.show} onValueChange={(show) => filter({ show: show as LineFilters["show"] })}>
              <SelectTrigger aria-label="Which lines" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every line</SelectItem>
                <SelectItem value="attention">Lines to look at</SelectItem>
                {findings
                  .filter((finding) => finding.lineIds.length)
                  .map((finding) => (
                    <SelectItem key={finding.key} value={finding.key}>
                      {finding.title}
                    </SelectItem>
                  ))}
                {/* What was being shown has just been put right: it still needs a name here. */}
                {filters.show !== "all" &&
                filters.show !== "attention" &&
                !findings.some((finding) => finding.key === filters.show) ? (
                  <SelectItem value={filters.show}>Put right</SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          ) : null}
          <Select value={filters.sort} onValueChange={(sort) => filter({ sort: sort as LineSort })}>
            <SelectTrigger aria-label="Sort by" className="text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(LINE_SORTS) as LineSort[]).map((sort) => (
                <SelectItem key={sort} value={sort}>
                  {LINE_SORTS[sort]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>

        <PmDataList<BaselineLineRow>
          rows={paging.rows}
          columns={columns}
          dense
          rowClassName={({ findings: found }) => (found.some((key) => key !== "unfinished") ? "bg-amber-50/60" : undefined)}
          empty={
            isFiltered ? (
              <PmEmptyState
                icon={Layers}
                title="No line matches"
                description="Change the search or the filters to see the others."
                action={
                  <Button type="button" variant="outline" onClick={() => setFilters(NO_LINE_FILTERS)}>
                    Clear
                  </Button>
                }
              />
            ) : (
              <PmEmptyState
                icon={Layers}
                title="No lines"
                description={isEditable ? "Bring the draft up to date with the BOQ to add them." : "This baseline has no lines."}
                action={
                  isEditable ? (
                    <Button type="button" onClick={() => setAsking("refresh")}>
                      Read the BOQ
                    </Button>
                  ) : undefined
                }
              />
            )
          }
          foot={
            <PmTableFoot
              left={rows.length === 1 ? "1 line" : `${rows.length.toLocaleString("en-IN")} lines`}
              right={`Budget ${formatINR(shownBudget)}`}
            />
          }
        />
        <Pager {...paging.pager} />
      </section>

      <BaselineFacts baseline={baseline} />

      <BaselineLineDialog
        line={lines.find((line) => line.controlAccountId === openLine) ?? null}
        basis={basis}
        previousId={position > 0 ? rows[position - 1].id : undefined}
        nextId={position >= 0 ? rows[position + 1]?.id : undefined}
        onOpen={setOpenLine}
        onChange={(id, changes) => changeLines(changeLine(lines, id, changes))}
        onRemove={(id) => {
          setOpenLine(null);
          changeLines(lines.filter((line) => line.controlAccountId !== id));
        }}
      />
      {isEditable ? (
        <>
          <BaselineBulkDatesDialog
            open={asking === "dates"}
            lines={lines}
            onOpenChange={(open) => setAsking(open ? "dates" : null)}
            onApply={(form) => changeLines(applyBulkDates(lines, form))}
          />
          <BaselineRefreshDialog
            open={asking === "refresh"}
            projectId={project?.globalProjectId ?? ""}
            lines={lines}
            basis={basis}
            onOpenChange={(open) => setAsking(open ? "refresh" : null)}
            onApply={changeLines}
          />
        </>
      ) : null}
      {isDraft ? (
        <BaselineApproveDialog
          open={asking === "approve"}
          draft={baseline}
          data={data}
          today={today}
          onOpenChange={(open) => setAsking(open ? "approve" : null)}
          onApproved={(approved) =>
            toast({
              title: approved.type === "Tender" ? "Tender price approved" : "Baseline approved",
              description:
                approved.type === "Tender"
                  ? `“${approved.label}” is kept to compare with.`
                  : `“${approved.label}” is now the plan in force.`,
            })
          }
        />
      ) : null}
      <ConfirmDialog
        open={asking === "delete"}
        onOpenChange={(open) => setAsking(open ? "delete" : null)}
        title={isDraft ? "Delete this draft?" : "Delete this baseline?"}
        description={
          isDraft
            ? `“${baseline.label}” and its ${lines.length.toLocaleString("en-IN")} ${lines.length === 1 ? "line" : "lines"} are removed for good.`
            : `“${baseline.label}” is removed for good, with the reason the plan was changed. Months saved against it keep their figures.`
        }
        destructive
        onConfirm={async () => {
          try {
            await deleteBaseline(baseline);
            toast({ title: isDraft ? "Draft deleted" : "Baseline deleted" });
            onDeleted(baseline.id);
          } catch (error) {
            toast({
              title: "Not deleted",
              description: failureMessage(error, "Check your connection and try again."),
              variant: "destructive",
            });
            throw error;
          }
        }}
      />
      <ConfirmDialog
        open={asking === "discard"}
        onOpenChange={(open) => setAsking(open ? "discard" : null)}
        title="Discard your changes?"
        description="What you have changed since the draft was last saved will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => change(fieldsOf(baseline))}
      />
      <ConfirmDialog
        open={asking === "leave"}
        onOpenChange={(open) => setAsking(open ? "leave" : null)}
        title="Leave without saving?"
        description="What you have changed since the draft was last saved will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => pending.current()}
      />
      <PlanLeaveGuard when={isDirty} isSaving={isSaving} />
    </PlanPage>
  );
}

const Missing = () => <span className="font-medium text-amber-700">Not set</span>;

/** Where the baseline came from and who decided what about it. */
function BaselineFacts({ baseline }: { baseline: ProjectBaseline }) {
  const facts: Array<[label: string, value: string | undefined]> = [
    ["Kind", BASELINE_TYPE_NAMES[baseline.type]],
    ["Version", String(baseline.version)],
    ["Budgeted at", baselineValueBasisLabels[baseline.valueBasis ?? "budget"]],
    ["Copied from", baseline.copiedFromLabel],
    ["Created by", baseline.createdByName],
    ["Created on", baseline.createdAt ? formatWhen(baseline.createdAt) : undefined],
    ["Last changed by", baseline.updatedByName],
    ["Last changed on", baseline.updatedAt ? formatWhen(baseline.updatedAt) : undefined],
    ["Approved by", baseline.approvedByName],
    ["Approved on", baseline.approvedOn ? formatDay(baseline.approvedOn) : undefined],
    ["Superseded on", baseline.supersededOn ? formatDay(baseline.supersededOn) : undefined],
    ["Superseded by", baseline.supersededByLabel],
    ["Note", baseline.status === "Draft" ? undefined : baseline.note],
  ];
  return (
    <section aria-label="Record" className={PLAN_CARD}>
      <h2 className="mb-3 text-[15px] font-semibold tracking-tight sm:text-base">Record</h2>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([label, value]) =>
          value ? (
            <div key={label} className={cn("min-w-0", label === "Note" && "sm:col-span-2 lg:col-span-4")}>
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 whitespace-pre-line break-words text-sm">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </section>
  );
}
