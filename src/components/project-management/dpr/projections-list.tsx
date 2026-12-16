"use client";

/**
 * Projection records — every projection on the project, read as records: the BOQ lines planned
 * for one scope over the same dates make one record (`buildDprProjectionRecords`). Newest period
 * first, one row per record, with the BOQ lines given in it at a glance. Open shows a record's
 * lines; Edit changes quantities (a revision with a reason, the baseline kept — rule P7), adds
 * lines or takes lines off. Ended records are locked while Settings › Limits › Past periods says so.
 *
 * Laid out after the user's mock-up (`sel-projections-colour`): four figures over what is shown,
 * the records in a card with the scope switch in its header, and a "Worth checking" list of real
 * findings (`buildDprProjectionChecks`, over the lines of the records shown) under it.
 */

import { useMemo, useState } from "react";
import {
  Eye,
  ListChecks,
  Pencil,
  Target,
  Trash2,
} from "lucide-react";
import {
  buildDprRateLookup,
  dprDoneValue,
  dprPlannedValue,
  dprUnpricedText,
  formatDprValue,
  formatDprValueCompact,
} from "@/lib/project-management-dpr-values";
import { daysInRange, type DprScope } from "@/lib/project-management-dpr";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import {
  DPR_DISTRIBUTION_LABELS,
  DPR_PERIOD_LABELS,
  dprCalendar,
  dprPastPeriodsLocked,
} from "@/lib/project-management-dpr-plan";
import {
  buildDprProjectionChecks,
  type DprProjectionCheckLine,
} from "@/lib/project-management-dpr-projection-checks";
import {
  buildDprProjectionRecords,
  type DprProjectionRecord,
  type DprRecordStatus,
} from "@/lib/project-management-dpr-records";
import {
  DprScopeTabs,
  formatDisplayDate,
  formatRangeCompact,
} from "@/components/project-management/dpr/dpr-shell";
import {
  ScopeBadge,
  countLines,
  projectionTerms,
  type ProjectionsContext,
} from "@/components/project-management/dpr/projections-shared";
import {
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprSlNoPill,
  DprFindingsList,
  DprStat,
  DprStatStrip,
} from "@/components/project-management/dpr/reports-parts";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const LIST_COLOURS = ["#c4b5fd", "#7c3aed"] as const;

/** How many SL Nos the BOQ lines column shows before "+N". */
const PREVIEW_COUNT = 3;

const ACTION_BUTTON = "h-8 rounded-[10px] px-2.5 text-xs font-bold";

/** Upcoming has no tone of its own among the report pills, so it is drawn here in the same shape. */
function StatusPill({ status, pastLocked }: { status: DprRecordStatus; pastLocked: boolean }) {
  if (status === "running") return <DprReportPill tone="success">Running</DprReportPill>;
  if (status === "ended") return <DprReportPill tone="neutral">{pastLocked ? "Ended · locked" : "Ended"}</DprReportPill>;
  return (
    <span className="whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-extrabold text-blue-700">
      Upcoming
    </span>
  );
}

const periodLabelOf = (record: DprProjectionRecord): string =>
  DPR_PERIOD_LABELS[record.periodType] ?? "Custom";

export function ProjectionList({
  context,
  onOpen,
  onPlan,
  onDeleteRecord,
}: {
  context: ProjectionsContext;
  /** Opens a record's screen — to read it, or straight into editing. */
  onOpen: (record: DprProjectionRecord, mode: "view" | "edit") => void;
  /** Opens Plan several lines with its line picker — the empty state's next step. */
  onPlan: () => void;
  /** Deletes every projection in the record; resolves true when it was deleted. The page owns the write, toast and reload. */
  onDeleteRecord: (record: DprProjectionRecord) => Promise<boolean>;
}) {
  const { data, actuals, today, canEdit, canDelete } = context;
  const terms = projectionTerms(data);
  const [scope, setScope] = useState<DprScope | "All">("All");
  const [deleting, setDeleting] = useState<DprProjectionRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const calendar = useMemo(() => dprCalendar(data.settings), [data.settings]);
  /** The table's columns (Settings › Columns, "projection-records"). */
  const col = dprColumnsShown(data.settings.hiddenColumns, "projection-records");
  /** Ended records are locked only while the project's settings lock past periods. */
  const pastLocked = dprPastPeriodsLocked(data.settings);
  /** The current SL No of each line (a sub-item renumbered since keeps its record row current). */
  const slNoById = useMemo(
    () => new Map(data.boqItems.map((item) => [item.id, item.boqSlNo])),
    [data.boqItems],
  );

  const records = useMemo(() => {
    const all = buildDprProjectionRecords(data.targets, today);
    return scope === "All" ? all : all.filter((record) => record.scope === scope);
  }, [data.targets, today, scope]);

  /** Every projection line in the records shown — what the figures and the checks read. */
  const rows = useMemo(() => records.flatMap((record) => record.targets), [records]);

  /** Planned quantity × the BOQ line's rate; lines with no rate are counted, never priced. */
  const rates = useMemo(() => buildDprRateLookup(data.boqItems), [data.boqItems]);
  const valueOf = useMemo(() => {
    const byKey = new Map(records.map((record) => [record.key, dprPlannedValue(record.targets, rates)]));
    return (record: DprProjectionRecord) => byKey.get(record.key) ?? dprPlannedValue(record.targets, rates);
  }, [records, rates]);
  const shownValue = useMemo(() => dprPlannedValue(rows, rates), [rows, rates]);
  /**
   * Work done on a record's lines inside the record's own dates × rate — the actual beside the
   * planned value. Work outside the period counts towards another record, never this one.
   */
  const actualOf = useMemo(() => {
    const byKey = new Map(
      records.map((record) => {
        const own = { startDate: record.startDate, endDate: record.endDate };
        return [record.key, dprDoneValue(record.targets, rates, (id) => actuals.total(id, own))] as const;
      }),
    );
    return (record: DprProjectionRecord) => byKey.get(record.key) ?? { value: 0, priced: 0, unpriced: 0 };
  }, [records, rates, actuals]);
  const shownActual = useMemo(
    () => records.reduce((sum, record) => sum + actualOf(record).value, 0),
    [records, actualOf],
  );
  /** Actual ÷ planned value over the priced lines shown; null with nothing priced to plan. */
  const shownAchieved = shownValue.value > 0 ? (shownActual / shownValue.value) * 100 : null;
  /** The register's items in the scope shown, and those with no projection at all. */
  const scopeItemCount = data.boqItems.filter((item) => scope === "All" || item.scope === scope).length;
  const unplannedCount = useMemo(() => {
    const planned = new Set(data.targets.map((target) => target.boqItemId));
    return data.boqItems.filter((item) => (scope === "All" || item.scope === scope) && !planned.has(item.id)).length;
  }, [data.boqItems, data.targets, scope]);

  /** The four figures, over the records shown. */
  const figures = useMemo(() => {
    const lines = new Set(rows.map((target) => target.boqItemId)).size;
    const periods = new Map(rows.map((target) => [`${target.startDate}|${target.endDate}`, target]));
    const revised = rows.filter((target) => (target.revisionNo ?? 0) > 0).length;
    const starts = rows.map((target) => target.startDate).sort();
    const ends = rows.map((target) => target.endDate).sort();
    const only = periods.size === 1 ? [...periods.values()][0] : null;
    return {
      lines,
      revised,
      period: only
        ? {
            value: formatRangeCompact(only.startDate, only.endDate),
            detail: `${DPR_PERIOD_LABELS[only.periodType] ?? "Custom"} · ${daysInRange(only.startDate, only.endDate)} days`,
          }
        : rows.length > 0
          ? {
              value: `${periods.size} periods`,
              detail: formatRangeCompact(starts[0], ends[ends.length - 1]),
            }
          : { value: "—", detail: "No projections" },
    };
  }, [rows]);

  const checks = useMemo(() => {
    const items = new Map<string, DprProjectionCheckLine>(
      data.boqItems.map((item) => [
        item.id,
        { boqSlNo: item.boqSlNo, unit: item.unit, boqQty: item.boqQty, scope: item.scope },
      ]),
    );
    return buildDprProjectionChecks(rows, {
      items,
      scope,
      decimalsFor: data.decimalsFor,
      workingDays: (target) => calendar.workingDays(target.startDate, target.endDate).length,
    });
  }, [rows, scope, data.boqItems, data.decimalsFor, calendar]);

  const handleDelete = async () => {
    const record = deleting;
    if (!record) return;
    setIsDeleting(true);
    try {
      if (await onDeleteRecord(record)) setDeleting(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {!data.isLoading ? (
        <DprStatStrip label="The records at a glance" columns={terms.values ? 6 : 4}>
          <DprStat
            label="Records"
            accent="#7c3aed"
            value={String(records.length)}
            detail={`${countLines(terms, figures.lines)} planned`}
          />
          <DprStat label="Period" accent="#2563eb" value={figures.period.value} detail={figures.period.detail} />
          <DprStat
            label="Revised"
            accent="#d97706"
            value={String(figures.revised)}
            detail={`${rows.length - figures.revised} still on baseline`}
          />
          {terms.values ? (
            <DprStat
              label="Planned value"
              accent="#059669"
              value={
                rows.length > 0 ? (
                  <span title={`${formatDprValue(shownValue.value)} planned`}>{formatDprValueCompact(shownValue.value)}</span>
                ) : (
                  "—"
                )
              }
              detail={rows.length === 0 ? "No projections" : dprUnpricedText(shownValue.unpriced) || "planned quantity × BOQ rate"}
            />
          ) : null}
          {terms.values ? (
            <DprStat
              label="Actual value"
              accent="#0284c7"
              value={
                rows.length > 0 ? (
                  <span title={`${formatDprValue(shownActual)} done`}>{formatDprValueCompact(shownActual)}</span>
                ) : (
                  "—"
                )
              }
              detail={rows.length === 0 ? "No projections" : "work done in each record's period × BOQ rate"}
            />
          ) : null}
          {terms.values ? (
            <DprStat
              label="Achieved"
              accent="#e11d48"
              value={shownAchieved === null ? "—" : `${Math.round(shownAchieved)}%`}
              valueClassName={shownAchieved !== null && shownAchieved < 100 - 1e-9 ? "text-rose-600" : undefined}
              detail={shownAchieved === null ? "Nothing priced is planned" : "actual value ÷ planned value"}
            />
          ) : (
            // The site's items carry no money: how many still have nothing planned instead.
            <DprStat
              label="Not planned"
              accent="#059669"
              value={String(unplannedCount)}
              detail={`of ${countLines(terms, scopeItemCount)}${scope === "All" ? "" : ` in ${scope}`}`}
            />
          )}
        </DprStatStrip>
      ) : null}

      <DprReportCard
        icon={ListChecks}
        colours={LIST_COLOURS}
        title="Projection records"
        subtitle={`Each period's projections for a scope, with the ${terms.lines} given in it`}
        aside={
          <>
            <InfoTip label="About projection records">
              A record is every {terms.line} planned for one scope over the same dates. Open it to see
              its lines. Edit it to change a quantity (a revision with a reason; the baseline is
              kept), add lines or take lines off.{" "}
              {pastLocked
                ? "Records whose period has ended are locked (Settings › Limits › Past periods)."
                : "A record whose period has ended can still be changed, after the fact (Settings › Limits › Past periods)."}
              {terms.values
                ? " Planned value is each line’s planned quantity × its BOQ rate; Actual value is the work recorded on those lines inside the record’s own dates × the same rate, and Achieved is one ÷ the other (red once an ended period falls short). A line with no rate is left out and marked *."
                : ""}
            </InfoTip>
            <DprScopeTabs value={scope} onChange={setScope} includeAll asField />
          </>
        }
      >
        {data.isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div>
            <DprReportZero
              icon={Target}
              colours={LIST_COLOURS}
              glow={["rgba(196, 181, 253, 0.6)", "rgba(147, 197, 253, 0.5)"]}
              title={`No ${scope === "All" ? "" : `${scope} `}projections yet`}
              text={`Plan what each ${terms.line} should achieve over a day, a week, a month or any range.`}
            />
            {canEdit ? (
              <div className="flex justify-center pb-8">
                <Button onClick={onPlan}>
                  <Target className="mr-2 h-4 w-4" /> Add projection
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          // One line per record, all of it inside the table: short values, so the columns size to
          // their content; a bounded height under a pinned header, and a narrow screen scrolls it
          // sideways.
          <Table stickyHeader containerClassName="max-h-[65vh]" className="min-w-full">
            <TableHeader>
              <TableRow>
                <TableHead className="whitespace-nowrap">SL No</TableHead>
                <TableHead className="whitespace-nowrap">Period</TableHead>
                {col("scope") ? <TableHead className="whitespace-nowrap">Scope</TableHead> : null}
                {col("days") ? (
                  <TableHead className="whitespace-nowrap text-right" title="Working days in the period">
                    Days
                  </TableHead>
                ) : null}
                {col("lines") ? <TableHead className="whitespace-nowrap">{terms.Lines}</TableHead> : null}
                {terms.values && col("plannedValue") ? (
                  <TableHead
                    className="whitespace-nowrap text-right"
                    title="Planned quantity × BOQ rate, over the record's lines"
                  >
                    Planned value
                  </TableHead>
                ) : null}
                {terms.values && col("actualValue") ? (
                  <TableHead
                    className="whitespace-nowrap text-right"
                    title="Work done on the record's lines inside its own dates × BOQ rate"
                  >
                    Actual value
                  </TableHead>
                ) : null}
                {terms.values && col("achieved") ? (
                  <TableHead className="whitespace-nowrap text-right" title="Actual value ÷ planned value">
                    Achieved
                  </TableHead>
                ) : null}
                {col("revised") ? <TableHead className="whitespace-nowrap">Revised</TableHead> : null}
                {col("spread") ? <TableHead className="whitespace-nowrap">Spread</TableHead> : null}
                {col("status") ? <TableHead className="whitespace-nowrap">Status</TableHead> : null}
                {col("madeBy") ? <TableHead className="whitespace-nowrap">Made by</TableHead> : null}
                <TableHead className="whitespace-nowrap text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((record, index) => {
                const range = formatRangeCompact(record.startDate, record.endDate);
                const periodLabel = periodLabelOf(record);
                const working = calendar.workingDays(record.startDate, record.endDate).length;
                const count = record.targets.length;
                const slNos = record.targets.map((target) => slNoById.get(target.boqItemId) || target.boqSlNo || "—");
                const preview = `${slNos.slice(0, PREVIEW_COUNT).join(" · ")}${
                  count > PREVIEW_COUNT ? ` +${count - PREVIEW_COUNT}` : ""
                }`;
                const fullList = record.targets
                  .map((target, lineIndex) => `${slNos[lineIndex]} ${target.description ?? ""}`.trim())
                  .join("\n");
                const spread =
                  record.distribution === "mixed"
                    ? "Mixed"
                    : (DPR_DISTRIBUTION_LABELS[record.distribution] ?? "Even");
                const ended = record.status === "ended" && pastLocked;
                const editTitle = ended
                  ? "This period has ended. Past periods are locked."
                  : !canEdit
                    ? `Needs ${terms.editRight}.`
                    : `Edit the ${record.scope} record for ${range}`;
                const deleteTitle = canDelete
                  ? `Delete the ${record.scope} record for ${range}`
                  : `Needs ${terms.deleteRight}.`;
                const value = valueOf(record);
                const unpriced = dprUnpricedText(value.unpriced);
                const actual = actualOf(record);
                /** Actual ÷ planned value; only judged once the period has ended. */
                const achieved = value.value > 0 ? (actual.value / value.value) * 100 : null;
                const short = record.status === "ended" && achieved !== null && achieved < 100 - 1e-9;
                const madeBy =
                  record.madeBy.length === 0
                    ? "—"
                    : `${record.madeBy[0]}${record.madeBy.length > 1 ? ` +${record.madeBy.length - 1}` : ""}`;
                return (
                  <TableRow
                    key={record.key}
                    className="cursor-pointer"
                    onClick={() => onOpen(record, "view")}
                  >
                    <TableCell className="whitespace-nowrap py-1.5">
                      <DprSlNoPill slNo={String(index + 1)} seed={record.key} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm tabular-nums" title={`${periodLabel} · ${range}`}>
                      <span className="font-bold">{periodLabel}</span>
                      <span className="text-muted-foreground"> · {range}</span>
                    </TableCell>
                    {col("scope") ? (
                    <TableCell className="whitespace-nowrap py-1.5">
                      <ScopeBadge scope={record.scope} />
                    </TableCell>
                    ) : null}
                    {col("days") ? (
                    <TableCell
                      className="whitespace-nowrap text-right text-sm tabular-nums"
                      title={`${working} working day${working === 1 ? "" : "s"}`}
                    >
                      {working}
                    </TableCell>
                    ) : null}
                    {col("lines") ? (
                    <TableCell className="whitespace-nowrap text-sm" title={fullList}>
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="shrink-0 font-extrabold tabular-nums">
                          {count} line{count === 1 ? "" : "s"}
                        </span>
                        <span className="block max-w-[220px] truncate text-xs tabular-nums text-muted-foreground">
                          {preview}
                        </span>
                      </span>
                    </TableCell>
                    ) : null}
                    {terms.values && col("plannedValue") ? (
                    <TableCell
                      className="whitespace-nowrap text-right text-sm font-bold tabular-nums"
                      title={unpriced ? `${unpriced} — left out of the value` : undefined}
                    >
                      {value.priced > 0 ? formatDprValue(value.value) : "—"}
                      {unpriced ? (
                        <>
                          <span className="ml-1 text-xs font-semibold text-muted-foreground" aria-hidden="true">
                            *
                          </span>
                          <span className="sr-only"> ({unpriced})</span>
                        </>
                      ) : null}
                    </TableCell>
                    ) : null}
                    {terms.values && col("actualValue") ? (
                      <TableCell
                        className={cn(
                          "whitespace-nowrap text-right text-sm font-bold tabular-nums",
                          record.status === "upcoming" && "text-muted-foreground",
                          short && "text-rose-600",
                        )}
                        title={
                          record.status === "upcoming"
                            ? "This period has not started yet."
                            : unpriced
                              ? `${unpriced} — left out of the value`
                              : undefined
                        }
                      >
                        {actual.priced > 0 ? formatDprValue(actual.value) : "—"}
                      </TableCell>
                    ) : null}
                    {terms.values && col("achieved") ? (
                      <TableCell
                        className={cn(
                          "whitespace-nowrap text-right text-sm font-semibold tabular-nums",
                          short ? "text-rose-600" : "text-muted-foreground",
                        )}
                        title={
                          record.status === "upcoming"
                            ? "This period has not started yet."
                            : record.status === "running"
                              ? "So far — the period is still running."
                              : undefined
                        }
                      >
                        {achieved !== null && record.status !== "upcoming" ? `${Math.round(achieved)}%` : "—"}
                      </TableCell>
                    ) : null}
                    {col("revised") ? (
                    <TableCell className="whitespace-nowrap py-1.5">
                      {record.revisedCount > 0 ? (
                        <DprReportPill tone="warning">
                          {record.revisedCount} of {count}
                        </DprReportPill>
                      ) : (
                        <DprReportPill tone="neutral">Baseline</DprReportPill>
                      )}
                    </TableCell>
                    ) : null}
                    {col("spread") ? <TableCell className="whitespace-nowrap text-sm">{spread}</TableCell> : null}
                    {col("status") ? (
                    <TableCell className="whitespace-nowrap py-1.5">
                      <StatusPill status={record.status} pastLocked={pastLocked} />
                    </TableCell>
                    ) : null}
                    {col("madeBy") ? (
                    <TableCell className="whitespace-nowrap text-sm" title={record.madeBy.join(", ") || undefined}>
                      <span className="block max-w-[160px] truncate">{madeBy}</span>
                    </TableCell>
                    ) : null}
                    <TableCell className="whitespace-nowrap py-1.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className={ACTION_BUTTON}
                          aria-label={`Open the ${record.scope} record for ${range}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpen(record, "view");
                          }}
                        >
                          <Eye className="mr-1 h-3.5 w-3.5" />
                          Open
                        </Button>
                        {/* A disabled button takes no pointer events, so its reason sits on a wrapper. */}
                        <span className="inline-flex" title={editTitle}>
                          <Button
                            size="sm"
                            variant="outline"
                            className={ACTION_BUTTON}
                            aria-label={`Edit the ${record.scope} record for ${range}`}
                            disabled={!canEdit || ended}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpen(record, "edit");
                            }}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </span>
                        <span className="inline-flex" title={deleteTitle}>
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8 rounded-[10px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete the ${record.scope} record for ${range}`}
                            disabled={!canDelete}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDeleting(record);
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DprReportCard>

      {!data.isLoading && rows.length > 0 ? (
        <DprFindingsList
          empty={`Every projection is within its ${terms.quantity} and on its first figure.`}
          findings={checks.map((check) => ({ key: check.key, tone: check.tone, title: check.title, detail: check.detail, mark: check.mark }))}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => (!open ? setDeleting(null) : undefined)}
        destructive
        loading={isDeleting}
        title="Delete this projection record?"
        description={
          deleting
            ? `${deleting.scope} · ${periodLabelOf(deleting)} ${formatDisplayDate(deleting.startDate)} – ${formatDisplayDate(
                deleting.endDate,
              )} · ${countLines(terms, deleting.targets.length)}. Their planned quantities leave ${terms.values ? "every report" : "the site's targets"}, including past periods.`
            : undefined
        }
        confirmLabel="Delete record"
        onConfirm={handleDelete}
      />
    </div>
  );
}
