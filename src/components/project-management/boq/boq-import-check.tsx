"use client";

/**
 * Steps 3 and 4 of the BOQ import: every row of the file with what will happen to it and why, before
 * anything is written; and what was written, once it is.
 */

import { useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, SearchX, UploadCloud } from "lucide-react";
import { HELD_COLUMN } from "@/components/project-management/boq/boq-table-classes";
import type { BoqImportOutcome } from "@/components/project-management/boq/use-boq-import";
import { useTurnPage } from "@/components/project-management/boq/use-turn-page";
import { DprFindingsList, DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, PmFormActions, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BoqColumnConfig } from "@/lib/project-management-boq-columns";
import {
  boqCellWords,
  boqImportCounts,
  boqImportFindings,
  boqLeftOutSheet,
  formatRowNumbers,
  type BoqColumnMap,
  type BoqImportRow,
  type BoqImportVerdict,
  type BoqImportWarningKind,
} from "@/lib/project-management-boq-import";

const count = (value: number) => value.toLocaleString("en-IN");
const lines = (value: number) => `${count(value)} ${value === 1 ? "line" : "lines"}`;
const rowsOf = (value: number) => `${count(value)} ${value === 1 ? "row" : "rows"}`;

const VERDICTS: Readonly<Record<BoqImportVerdict, { label: string; tone: StatusTone }>> = {
  new: { label: "New", tone: "success" },
  changed: { label: "In the BOQ, differs", tone: "warning" },
  existing: { label: "In the BOQ", tone: "neutral" },
  repeated: { label: "Repeated in the file", tone: "warning" },
  problem: { label: "Has a problem", tone: "danger" },
};

/** A result, or one kind of warning on the new rows. */
type RowFilter = "all" | BoqImportVerdict | BoqImportWarningKind;

const VERDICT_FILTERS = Object.entries(VERDICTS).map(([value, { label }]) => ({
  value: value as BoqImportVerdict,
  label,
}));

const passes = (row: BoqImportRow, filter: RowFilter): boolean =>
  filter === "all" ||
  row.verdict === filter ||
  (row.verdict === "new" && row.warnings.some((warning) => warning.kind === filter));

const reasonsOf = (row: BoqImportRow): string[] =>
  row.verdict === "new" ? row.warnings.map((warning) => warning.text) : row.problems;

type CheckColumn = PmListColumn<BoqImportRow & { id: string }>;

/** The line's own values, on both sides of the reason so it is read without scrolling. */
const NAMING_COLUMNS = ["ERP SL NO", "BOQ SL No", "Description"];
const OTHER_COLUMNS = [
  "Unit",
  "QTY",
  "Unit Rate",
  "Total Amount",
  "Budget Price",
  "F&I %",
  "Scope 1",
  "Scope 2",
  "Start Date",
  "End Date",
];

const NUMBER_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 4 });

function LeftOutButton({ rows, headers, fileName }: { rows: readonly BoqImportRow[]; headers: readonly string[]; fileName: string }) {
  return (
    <PmExportButton
      filename={`${fileName.replace(/\.xlsx$/i, "")} rows left out`}
      sheetName="Rows left out"
      label="Rows left out"
      disabled={rows.every((row) => row.verdict === "new")}
      build={() => boqLeftOutSheet(rows, headers)}
    />
  );
}

export function BoqImportCheck({
  rows,
  headers,
  fileName,
  map,
  columns,
  projectName,
  progress,
  error,
  onBack,
  onImport,
}: {
  rows: readonly BoqImportRow[];
  headers: readonly string[];
  fileName: string;
  map: BoqColumnMap;
  columns: readonly BoqColumnConfig[];
  projectName: string;
  /** 0 to 1 while the lines are being written, else null. */
  progress: number | null;
  /** Why the last try wrote nothing. */
  error: string | null;
  onBack: () => void;
  onImport: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<RowFilter>("all");
  const [confirming, setConfirming] = useState(false);
  const importing = progress !== null;

  const counts = useMemo(() => boqImportCounts(rows), [rows]);
  const findings = useMemo(() => boqImportFindings(rows), [rows]);
  const wanted = useDeferredValue(search).trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.filter(
        (row) =>
          passes(row, filter) &&
          (!wanted ||
            [row.rowNumber, row.data["ERP SL NO"], row.data["BOQ SL No"], row.data.Description, ...reasonsOf(row)].some(
              (value) => String(value ?? "").toLowerCase().includes(wanted),
            )),
      ),
    [filter, rows, wanted],
  );
  const paging = usePaging(shown);
  const { listRef, turnPage } = useTurnPage(paging.pager.onPage);

  const labels = new Map(columns.map((column) => [column.key, column.label]));
  const leftOut = rows.length - counts.new;
  const held = counts.existing + counts.changed;

  /** What will be stored, or on a row left out, what the file says: a refused “two” is not a 0. */
  const cellOf = (row: BoqImportRow, key: string, isNumber: boolean): string => {
    if (row.verdict === "new") {
      const value = row.data[key];
      return typeof value === "number" ? NUMBER_FORMAT.format(value) : String(value ?? "");
    }
    const words = map[key] ? boqCellWords(row.cells[map[key]]) : "";
    return isNumber && words && Number.isFinite(Number(words)) ? NUMBER_FORMAT.format(Number(words)) : words;
  };

  const valueColumn = (key: string): CheckColumn => {
    const isNumber = columns.some(
      (column) => column.key === key && (column.dataType === "number" || column.dataType === "percentage"),
    );
    const isDescription = key === "Description";
    return {
      header: labels.get(key) ?? key,
      align: isNumber ? "right" : undefined,
      mobile: isDescription ? "title" : undefined,
      className: isDescription ? "min-w-48 max-w-52 2xl:max-w-80" : isNumber ? "whitespace-nowrap tabular-nums" : "max-w-48",
      cell: (row) => {
        const words = cellOf(row, key, isNumber);
        if (!words) return <span className="text-muted-foreground">{isDescription ? "No description" : "–"}</span>;
        return (
          <span className="block truncate" title={words}>
            {words}
          </span>
        );
      },
    };
  };

  const listColumns: CheckColumn[] = [
    { header: "Excel row", className: `whitespace-nowrap tabular-nums ${HELD_COLUMN}`, cell: (row) => row.rowNumber },
    {
      header: "Result",
      mobile: "aside",
      className: "whitespace-nowrap",
      cell: (row) => <StatusBadge tone={VERDICTS[row.verdict].tone}>{VERDICTS[row.verdict].label}</StatusBadge>,
    },
    ...NAMING_COLUMNS.map(valueColumn),
    {
      header: "Why, or what to know",
      mobile: "title",
      className: "min-w-80",
      cell: (row) => {
        const reasons = reasonsOf(row);
        if (!reasons.length) return row.verdict === "new" ? "Ready to be added." : "";
        return (
          <ul className={row.verdict === "problem" ? "space-y-0.5 text-rose-700" : "space-y-0.5 text-slate-700"}>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        );
      },
    },
    ...OTHER_COLUMNS.map(valueColumn),
  ];

  const change = (next: { search?: string; filter?: RowFilter }) => {
    if (next.search !== undefined) setSearch(next.search);
    if (next.filter !== undefined) setFilter(next.filter);
    paging.pager.onPage(1);
  };

  return (
    <div className="space-y-4">
      {error ? <PmLoadError message={error} /> : null}

      <DprStatStrip label="What the check found" columns={4}>
        <DprStat label="New" value={count(counts.new)} detail="will be added" accent="#059669" />
        <DprStat
          label="In the BOQ already"
          value={count(held)}
          detail={counts.changed ? `${count(counts.changed)} ${counts.changed === 1 ? "differs" : "differ"}, not changed` : "not changed"}
          accent="#64748b"
          valueClassName={counts.changed ? "text-amber-700" : undefined}
        />
        <DprStat label="Repeated in the file" value={count(counts.repeated)} detail="the first one counts" accent="#d97706" />
        <DprStat
          label="With a problem"
          value={count(counts.problem)}
          detail="left out until corrected"
          accent="#e11d48"
          valueClassName={counts.problem ? "text-rose-600" : undefined}
        />
      </DprStatStrip>

      {findings.length ? (
        <DprFindingsList
          title="Worth checking before you import"
          empty=""
          findings={findings.map((finding) => ({
            key: finding.kind,
            tone: "warning",
            mark: count(finding.rows.length),
            title: finding.title,
            detail: `Excel ${finding.rows.length === 1 ? "row" : "rows"} ${formatRowNumbers(finding.rows)}. ${finding.detail}`,
            action: (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0"
                onClick={() => change({ filter: finding.kind })}
              >
                Show {finding.rows.length === 1 ? "it" : "them"}
              </Button>
            ),
          }))}
        />
      ) : null}

      <FilterBar
        search={{
          value: search,
          onChange: (value) => change({ search: value }),
          placeholder: "Search rows",
          label: "Search by Excel row, serial, description or reason",
        }}
        activeCount={filter === "all" ? 0 : 1}
        onClear={() => change({ search: "", filter: "all" })}
        summary={shown.length < rows.length ? `${count(shown.length)} of ${count(rows.length)} rows` : null}
        actions={leftOut ? <LeftOutButton rows={rows} headers={headers} fileName={fileName} /> : null}
      >
        <Select value={filter} onValueChange={(value) => change({ filter: value as RowFilter })}>
          <SelectTrigger className="text-left" aria-label="Show which rows">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Every row ({count(rows.length)})</SelectItem>
            {VERDICT_FILTERS.map(({ value, label }) => (
              <SelectItem key={value} value={value} disabled={!counts[value]}>
                {label} ({count(counts[value])})
              </SelectItem>
            ))}
            {findings.map((finding) => (
              <SelectItem key={finding.kind} value={finding.kind}>
                New: {finding.title} ({count(finding.rows.length)})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>

      <div ref={listRef} className="scroll-mt-20 space-y-4">
        <PmDataList
          rows={paging.rows.map((row) => ({ ...row, id: String(row.rowNumber) }))}
          columns={listColumns}
          dense
          maxHeightClassName="sm:max-h-[min(70dvh,44rem)]"
          empty={
            <PmEmptyState
              icon={SearchX}
              title="No row matches"
              description="Nothing in the file matches the search and the choice of rows."
              action={
                <Button type="button" variant="outline" onClick={() => change({ search: "", filter: "all" })}>
                  Clear filters
                </Button>
              }
            />
          }
        />
        <Pager {...paging.pager} onPage={turnPage} />
      </div>

      {importing ? (
        <div className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Adding the lines. Keep this page open until it finishes.</span>
            <span className="tabular-nums">{Math.round(progress * 100)}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Lines added"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="h-2 overflow-hidden rounded-full bg-violet-200"
          >
            <div className="h-full rounded-full bg-violet-600 transition-all" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      ) : null}

      <PmFormActions>
        <Button type="button" variant="outline" onClick={onBack} disabled={importing}>
          Back to the columns
        </Button>
        <Button type="button" onClick={() => setConfirming(true)} disabled={importing || !counts.new}>
          {importing ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <UploadCloud className="mr-2 h-4 w-4" aria-hidden="true" />
          )}
          {counts.new ? `Add ${lines(counts.new)}` : "Nothing new to add"}
        </Button>
      </PmFormActions>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Add ${lines(counts.new)} to the BOQ?`}
        description={[
          `${counts.new === 1 ? "It goes" : "They go"} into the BOQ of ${projectName || "this project"}.`,
          leftOut ? `${rowsOf(leftOut)} of the file ${leftOut === 1 ? "is" : "are"} left out.` : "",
          "Nothing already in the BOQ is changed.",
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel={`Add ${lines(counts.new)}`}
        onConfirm={onImport}
      />
    </div>
  );
}

export function BoqImportDone({
  outcome,
  rows,
  headers,
  fileName,
  mappingId,
  retrying,
  error,
  onRetry,
  onOtherFile,
}: {
  outcome: BoqImportOutcome;
  rows: readonly BoqImportRow[];
  headers: readonly string[];
  fileName: string;
  mappingId: string;
  retrying: boolean;
  error: string | null;
  onRetry: () => void;
  onOtherFile: () => void;
}) {
  const { added, addedByOthers, failed, reason } = outcome;
  const leftOut = rows.length - boqImportCounts(rows).new;
  return (
    <div className="space-y-4">
      {failed.length ? (
        <PmLoadError
          message={`${lines(failed.length)} not added (Excel ${failed.length === 1 ? "row" : "rows"} ${formatRowNumbers(
            failed.map((row) => row.rowNumber),
          )}). ${error ?? reason}`}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : (
        <p
          role="status"
          className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            {added ? `${lines(added)} added to the BOQ.` : "Nothing was added: every line was in the BOQ already."}
          </span>
        </p>
      )}

      {addedByOthers ? (
        <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            {lines(addedByOthers)} came into the BOQ from somewhere else after the check, and{" "}
            {addedByOthers === 1 ? "was" : "were"} left as {addedByOthers === 1 ? "it is" : "they are"} there.
          </span>
        </p>
      ) : null}

      <DprStatStrip label="What the import did" columns={4}>
        <DprStat label="Rows read" value={count(rows.length)} detail={fileName} accent="#7c3aed" />
        <DprStat label="Added" value={count(added)} detail="new lines in the BOQ" accent="#059669" valueClassName="text-emerald-700" />
        <DprStat label="Left out" value={count(leftOut + addedByOthers)} detail="not new, or with a problem" accent="#d97706" />
        <DprStat
          label="Not saved"
          value={count(failed.length)}
          detail={failed.length ? `try ${failed.length === 1 ? "it" : "them"} again` : "none"}
          accent="#e11d48"
          valueClassName={failed.length ? "text-rose-600" : undefined}
        />
      </DprStatStrip>

      <PmFormActions>
        {leftOut ? <LeftOutButton rows={rows} headers={headers} fileName={fileName} /> : null}
        <Button type="button" variant="outline" onClick={onOtherFile} disabled={retrying}>
          Import another file
        </Button>
        <Button asChild>
          <Link href={`/project-management/boq/costing?project=${encodeURIComponent(mappingId)}`}>Open BOQ costing</Link>
        </Button>
      </PmFormActions>
    </div>
  );
}
