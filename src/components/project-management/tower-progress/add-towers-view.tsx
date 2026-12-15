"use client";

/**
 * Add towers — a full page for entering many towers at once (the user, 2026-12-01: "add tower in
 * new page … keep multiple adding system").
 *
 * Each row is one tower, with the fields the project's field control shows and its own tower fields.
 * Rows come in five ways: one at a time, ten at a time, a numbered series (T-001 … T-050), a block
 * pasted from Excel or Sheets (into the table, or through the paste box), or — for a whole client
 * schedule — the file import. Every row is checked as it is typed: against the project's towers,
 * against the other rows, and against the project's field rules. Save writes every ready row in one
 * go; rows that still need attention stay on the page with their problems shown.
 *
 * Desktop is a sideways-scrolling table with the Location No and Tower No columns pinned; a phone
 * gets one card per row. Only one of the two is mounted, so inputs and pop-overs never exist twice.
 * Location Nos (the tower's place on the line) are checked like tower numbers: unique on the project
 * and on the page.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ClipboardPaste,
  Eraser,
  ListOrdered,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/shared/info-tip";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  looksLikeBay,
  sequencesForNewTowers,
  towerProgressHref,
  type ProjectTowerDraft,
} from "@/lib/project-management-tower-progress";
import { importTowers } from "@/lib/project-management-tower-service";
import { CustomFieldInput } from "./tower-custom-fields";
import { TowerImportDialog } from "./tower-dialogs";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressHero,
  TowerProgressShell,
} from "./tower-progress-ui";
import { useTowerProgress } from "./tower-progress-provider";
import {
  hasTowerFormContent,
  towerColumnWidth,
  towerDraftFromValues,
  towerFormValue,
  useTowerFormColumns,
  withTowerFormValue,
  TowerBuiltInInput,
  type TowerFormColumn,
} from "./tower-form-fields";
import {
  applyPastedGrid,
  isMultiCellPaste,
  newTowerRow,
  newTowerRows,
  parsePastedGrid,
  type AddTowerRow,
} from "./add-towers-model";
import { TowerPasteDialog, TowerSeriesDialog, type TowerSeriesResult } from "./add-towers-dialogs";

const STARTING_ROWS = 5;

type RowStatus = "empty" | "ready" | "invalid";

interface EvaluatedRow {
  row: AddTowerRow;
  status: RowStatus;
  draft: ProjectTowerDraft;
  errors: Record<string, string>;
}

export function AddTowersView() {
  const router = useRouter();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const { mappingId, project, towers, settings, permissions, actor, reload } = useTowerProgress();
  const columns = useTowerFormColumns();

  const [rows, setRows] = useState<AddTowerRow[]>(() => newTowerRows(STARTING_ROWS));
  /** Required-but-blank problems show once a save has been tried; the rest show as typed. */
  const [attempted, setAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSeriesOpen, setIsSeriesOpen] = useState(false);
  const [isPasteOpen, setIsPasteOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const projectTowerNos = useMemo(() => towers.map((tower) => tower.towerNo), [towers]);
  const projectLocationNos = useMemo(
    () => towers.map((tower) => tower.locationNo ?? "").filter(Boolean),
    [towers],
  );
  const towerConfig = useMemo(
    () => ({ fieldControl: settings.fieldControl, towerFields: settings.towerFields }),
    [settings.fieldControl, settings.towerFields],
  );

  /** Every row checked: against the project's towers, its rules, and the other rows on the page. */
  const evaluated = useMemo<EvaluatedRow[]>(() => {
    const counts = new Map<string, number>();
    const locationCounts = new Map<string, number>();
    rows.forEach((row) => {
      const towerNo = row.values.towerNo.trim().toLowerCase();
      if (towerNo) counts.set(towerNo, (counts.get(towerNo) ?? 0) + 1);
      const locationNo = row.values.locationNo.trim().toLowerCase();
      if (locationNo) locationCounts.set(locationNo, (locationCounts.get(locationNo) ?? 0) + 1);
    });
    return rows.map((row): EvaluatedRow => {
      const { draft, errors } = towerDraftFromValues(row.values, towerConfig, {
        existingTowerNos: projectTowerNos,
        existingLocationNos: projectLocationNos,
      });
      if (!hasTowerFormContent(row.values)) return { row, status: "empty", draft, errors: {} };
      const towerNo = row.values.towerNo.trim();
      if (towerNo && (counts.get(towerNo.toLowerCase()) ?? 0) > 1 && !errors.towerNo) {
        errors.towerNo = `${towerNo} is entered more than once on this page.`;
      }
      const locationNo = row.values.locationNo.trim();
      if (locationNo && (locationCounts.get(locationNo.toLowerCase()) ?? 0) > 1 && !errors.locationNo) {
        errors.locationNo = `Location No ${locationNo} is entered more than once on this page.`;
      }
      return { row, status: Object.keys(errors).length ? "invalid" : "ready", draft, errors };
    });
  }, [rows, towerConfig, projectTowerNos, projectLocationNos]);

  const readyCount = evaluated.filter((entry) => entry.status === "ready").length;
  const invalidCount = evaluated.filter((entry) => entry.status === "invalid").length;
  const emptyCount = evaluated.length - readyCount - invalidCount;

  /** A problem is shown when it is about something typed, or once a save has been tried. */
  const visibleError = (entry: EvaluatedRow, column: TowerFormColumn): string | undefined => {
    const error = entry.errors[column.key];
    if (!error) return undefined;
    const value = towerFormValue(entry.row.values, column);
    const typed = value !== undefined && value !== "" && value !== false;
    return attempted || typed ? error : undefined;
  };

  // Typed rows are not thrown away by an accidental close or reload.
  const hasUnsaved = readyCount + invalidCount > 0;
  useEffect(() => {
    if (!hasUnsaved || isSaving) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved, isSaving]);

  /* ── Row edits ─────────────────────────────────────────────────────────────────────────────── */

  const setCell = useCallback((rowId: string, column: TowerFormColumn, value: unknown) => {
    setRows((current) =>
      current.map((row) =>
        row.id === rowId
          ? { ...row, values: withTowerFormValue(row.values, column, value as string | number | boolean | undefined) }
          : row,
      ),
    );
  }, []);

  const addRows = (count: number) => setRows((current) => [...current, ...newTowerRows(count)]);

  const removeRow = (rowId: string) =>
    setRows((current) => {
      const next = current.filter((row) => row.id !== rowId);
      return next.length ? next : newTowerRows(1);
    });

  /** Drops untouched rows, keeping one so there is somewhere to type. */
  const removeEmptyRows = () =>
    setRows((current) => {
      const kept = current.filter((row) => hasTowerFormContent(row.values));
      return kept.length ? kept : newTowerRows(1);
    });

  /** New rows replace the untouched ones at the end rather than landing after them. */
  const appendRows = (added: AddTowerRow[]) =>
    setRows((current) => {
      let end = current.length;
      while (end > 0 && !hasTowerFormContent(current[end - 1].values)) end -= 1;
      return [...current.slice(0, end), ...added];
    });

  const usedTowerNos = useMemo(() => {
    const set = new Set(projectTowerNos.map((towerNo) => towerNo.trim().toLowerCase()));
    rows.forEach((row) => {
      const towerNo = row.values.towerNo.trim().toLowerCase();
      if (towerNo) set.add(towerNo);
    });
    return set;
  }, [projectTowerNos, rows]);

  const usedLocationNos = useMemo(() => {
    const set = new Set(projectLocationNos.map((locationNo) => locationNo.trim().toLowerCase()));
    rows.forEach((row) => {
      const locationNo = row.values.locationNo.trim().toLowerCase();
      if (locationNo) set.add(locationNo);
    });
    return set;
  }, [projectLocationNos, rows]);

  const handleSeries = ({ towerNos, locationNos, shared }: TowerSeriesResult) => {
    const towerNoColumn = columns.find((column) => column.builtIn === "towerNo");
    if (!towerNoColumn) return;
    appendRows(
      towerNos.map((towerNo, index) => {
        const row = newTowerRow();
        const locationNo = locationNos?.[index];
        row.values = { ...row.values, ...shared, towerNo, ...(locationNo ? { locationNo } : {}) };
        return row;
      }),
    );
    toast({ title: `${towerNos.length} row${towerNos.length === 1 ? "" : "s"} added` });
  };

  const handlePasteDialog = (grid: string[][], headings: "yes" | "no") => {
    // Pasted rows replace the untouched ones at the end.
    let end = rows.length;
    while (end > 0 && !hasTowerFormContent(rows[end - 1].values)) end -= 1;
    const result = applyPastedGrid(rows.slice(0, end), grid, columns, { row: end, column: 0 }, { headings });
    setRows(result.rows.length ? result.rows : newTowerRows(1));
    toast({
      title: `${result.filled} row${result.filled === 1 ? "" : "s"} pasted`,
      description: result.byHeading ? "Columns were matched by their headings." : undefined,
    });
  };

  /** A block pasted into a cell fills the table from that cell. A single value is left to the input. */
  const handleCellPaste = (event: ClipboardEvent<HTMLElement>, rowIndex: number, columnIndex: number) => {
    const text = event.clipboardData.getData("text/plain");
    if (!text || !isMultiCellPaste(text)) return;
    event.preventDefault();
    const result = applyPastedGrid(rows, parsePastedGrid(text), columns, { row: rowIndex, column: columnIndex });
    setRows(result.rows);
    toast({
      title: `${result.filled} row${result.filled === 1 ? "" : "s"} filled from the paste`,
      description: result.byHeading ? "Columns were matched by their headings." : undefined,
    });
  };

  /** Up / Down / Enter move between rows in the same column; Enter on the last row adds one. */
  const handleCellKeyDown = (event: KeyboardEvent<HTMLInputElement>, rowIndex: number, columnIndex: number) => {
    const move = event.key === "ArrowDown" || event.key === "Enter" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    const target = rowIndex + move;
    if (target < 0) return;
    event.preventDefault();
    const focus = () =>
      gridRef.current
        ?.querySelector<HTMLInputElement>(`[data-cell="${target}:${columnIndex}"]`)
        ?.focus();
    if (target >= rows.length) {
      if (event.key !== "Enter") return;
      addRows(1);
      window.setTimeout(focus, 0);
      return;
    }
    focus();
  };

  /* ── Save ──────────────────────────────────────────────────────────────────────────────────── */

  const save = async (stayForMore: boolean) => {
    if (!project || !actor) return;
    setAttempted(true);
    const ready = evaluated.filter((entry) => entry.status === "ready");
    if (!ready.length) {
      toast({
        title: "Nothing to save yet",
        description: invalidCount
          ? "Fix the highlighted rows first."
          : "Type a tower number into a row, or fill a series.",
        variant: "destructive",
      });
      return;
    }
    setIsSaving(true);
    try {
      // In the order typed: by number on a line that runs by number, else after the last tower.
      const places = sequencesForNewTowers(
        towers,
        ready.map((entry) => entry.draft.towerNo),
      );
      const written = await importTowers(
        project,
        // "BAY-1", "Bay 2": a bay, as an import reads it (2026-12-15); Edit tower can change it.
        ready.map((entry, index) => ({
          ...entry.draft,
          sequence: places[index],
          ...(looksLikeBay(entry.draft.towerNo) ? { kind: "bay" as const } : {}),
        })),
        actor,
        { action: "Add Towers" },
      );
      const savedIds = new Set(ready.map((entry) => entry.row.id));
      const remaining = rows.filter((row) => !savedIds.has(row.id) && hasTowerFormContent(row.values));
      await reload();
      toast({
        title: `${written} tower${written === 1 ? "" : "s"} added`,
        description: remaining.length
          ? `${remaining.length} row${remaining.length === 1 ? "" : "s"} still need attention.`
          : undefined,
      });
      if (remaining.length) {
        setRows(remaining);
      } else if (stayForMore) {
        setRows(newTowerRows(STARTING_ROWS));
        setAttempted(false);
      } else {
        router.push(towerProgressHref(mappingId, "towers"));
      }
    } catch (error) {
      console.error("Failed to add towers:", error);
      toast({
        title: "The towers were not all saved",
        description: "Some may have been created. Open the register to check before saving again.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  /* ── Cells ─────────────────────────────────────────────────────────────────────────────────── */

  const renderInput = (entry: EvaluatedRow, column: TowerFormColumn, rowIndex: number, columnIndex: number) => {
    const error = visibleError(entry, column);
    const id = `add-${entry.row.id}-${column.key}`;
    if (column.builtIn) {
      return (
        <TowerBuiltInInput
          column={column as TowerFormColumn & { builtIn: NonNullable<TowerFormColumn["builtIn"]> }}
          id={id}
          value={entry.row.values[column.builtIn]}
          onChange={(value) => setCell(entry.row.id, column, value)}
          invalid={Boolean(error)}
          disabled={isSaving}
          dataCell={`${rowIndex}:${columnIndex}`}
          onKeyDown={(event) => handleCellKeyDown(event, rowIndex, columnIndex)}
        />
      );
    }
    return (
      <CustomFieldInput
        field={column.field!}
        id={id}
        compact
        value={entry.row.values.customFields[column.key]}
        onChange={(value) => setCell(entry.row.id, column, value)}
        invalid={Boolean(error)}
        disabled={isSaving}
      />
    );
  };

  /** The pinned columns: the first, and Tower No beside a Location No column that comes first. */
  const pinnedClass = (columnIndex: number, header: boolean) => {
    if (columnIndex === 0) return cn("sticky left-10", header ? "z-20" : "z-10 bg-card");
    if (columnIndex === 1 && columns[0]?.builtIn === "locationNo" && columns[1]?.builtIn === "towerNo") {
      return cn("sticky left-[8.5rem]", header ? "z-20" : "z-10 bg-card");
    }
    return undefined;
  };

  const statusPill = (status: RowStatus) =>
    status === "ready" ? (
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">Ready</span>
    ) : status === "invalid" ? (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">Check</span>
    ) : (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Empty</span>
    );

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Add towers"
        icon={Plus}
        band="emerald"
        backTo={towerProgressHref(mappingId, "towers")}
        actions={
          <>
            <Button
              variant="outline"
              className={HERO_SECONDARY_BUTTON}
              onClick={() => void save(true)}
              disabled={isSaving || !readyCount}
            >
              Save &amp; add more
            </Button>
            <Button className={HERO_PRIMARY_BUTTON} onClick={() => void save(false)} disabled={isSaving}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {readyCount ? `Save ${readyCount} tower${readyCount === 1 ? "" : "s"}` : "Save"}
            </Button>
          </>
        }
      />

      {/* ── Ways to add ──────────────────────────────────────────────────────────────────────── */}
      <section className="space-y-3 rounded-2xl border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => addRows(1)} disabled={isSaving}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add row
          </Button>
          <Button variant="outline" size="sm" onClick={() => addRows(10)} disabled={isSaving}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add 10 rows
          </Button>
          <Button variant="outline" size="sm" onClick={() => setIsSeriesOpen(true)} disabled={isSaving}>
            <ListOrdered className="mr-1.5 h-4 w-4" />
            Fill a series
          </Button>
          <Button variant="outline" size="sm" onClick={() => setIsPasteOpen(true)} disabled={isSaving}>
            <ClipboardPaste className="mr-1.5 h-4 w-4" />
            Paste from Excel
          </Button>
          {permissions.importTowers ? (
            <Button variant="outline" size="sm" onClick={() => setIsImportOpen(true)} disabled={isSaving}>
              <Upload className="mr-1.5 h-4 w-4" />
              Import file
            </Button>
          ) : null}
          {emptyCount && rows.length > 1 ? (
            <Button variant="ghost" size="sm" onClick={removeEmptyRows} disabled={isSaving}>
              <Eraser className="mr-1.5 h-4 w-4" />
              Remove empty rows
            </Button>
          ) : null}
          <InfoTip label="About adding several towers">
            Copy rows from Excel or Google Sheets and paste into any cell: the block fills the table from that cell,
            adding rows as needed, and a heading row is matched to the columns by name. Up, Down and Enter move
            between rows; Enter on the last row adds a new one. Empty rows are ignored when you save.
          </InfoTip>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800">
            {readyCount} ready
          </span>
          {invalidCount ? (
            <span className="rounded-full bg-red-100 px-2.5 py-1 font-semibold text-red-700">
              {invalidCount} need{invalidCount === 1 ? "s" : ""} attention
            </span>
          ) : null}
          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
            {emptyCount} empty
          </span>
          <span className="text-muted-foreground">
            {towers.length} tower{towers.length === 1 ? "" : "s"} already on {project?.projectName ?? "this project"}
          </span>
        </div>
      </section>

      {/* ── Rows ─────────────────────────────────────────────────────────────────────────────── */}
      <div ref={gridRef} className="min-w-0">
        {isMobile ? (
          <div className="space-y-3">
            {evaluated.map((entry, rowIndex) => (
              <div key={entry.row.id} className="space-y-3 rounded-2xl border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-sm font-semibold">Row {rowIndex + 1}</span>
                    {statusPill(entry.status)}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9"
                    onClick={() => removeRow(entry.row.id)}
                    disabled={isSaving}
                    aria-label={`Remove row ${rowIndex + 1}`}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-3">
                  {columns.map((column, columnIndex) => {
                    const error = visibleError(entry, column);
                    return (
                      <div
                        key={column.key}
                        className="min-w-0 space-y-1"
                        onPaste={(event) => handleCellPaste(event, rowIndex, columnIndex)}
                      >
                        <label htmlFor={`add-${entry.row.id}-${column.key}`} className="text-xs font-medium">
                          {column.label}
                          {column.required ? <span className="text-destructive"> *</span> : null}
                        </label>
                        {renderInput(entry, column, rowIndex, columnIndex)}
                        {error ? <p className="text-xs text-destructive">{error}</p> : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          // A native scroll box: the shared ScrollArea swallows the sideways scrollbar.
          <div className="min-w-0 overflow-x-auto rounded-2xl border bg-card">
            <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 z-20 w-10 min-w-10 border-b bg-muted px-2 py-2 text-left text-xs font-semibold text-muted-foreground">
                    #
                  </th>
                  {columns.map((column, columnIndex) => (
                    <th
                      key={column.key}
                      className={cn(
                        "border-b bg-muted px-2 py-2 text-left text-xs font-semibold text-muted-foreground",
                        towerColumnWidth(column),
                        pinnedClass(columnIndex, true),
                      )}
                    >
                      {column.label}
                      {column.required ? <span className="text-destructive"> *</span> : null}
                    </th>
                  ))}
                  <th className="w-12 border-b bg-muted px-2 py-2">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {evaluated.map((entry, rowIndex) => (
                  <tr key={entry.row.id}>
                    <td className="sticky left-0 z-10 w-10 min-w-10 border-b bg-card px-2 py-2 align-top">
                      <span
                        className={cn(
                          "mt-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums",
                          entry.status === "ready"
                            ? "bg-emerald-100 text-emerald-800"
                            : entry.status === "invalid"
                              ? "bg-red-100 text-red-700"
                              : "bg-slate-100 text-slate-500",
                        )}
                        title={entry.status === "ready" ? "Ready" : entry.status === "invalid" ? "Needs attention" : "Empty"}
                      >
                        {rowIndex + 1}
                      </span>
                    </td>
                    {columns.map((column, columnIndex) => {
                      const error = visibleError(entry, column);
                      return (
                        <td
                          key={column.key}
                          className={cn(
                            "border-b px-1.5 py-1.5 align-top",
                            towerColumnWidth(column),
                            pinnedClass(columnIndex, false),
                          )}
                          onPaste={(event) => handleCellPaste(event, rowIndex, columnIndex)}
                        >
                          {renderInput(entry, column, rowIndex, columnIndex)}
                          {error ? (
                            <p className="mt-1 max-w-56 text-[11px] leading-tight text-destructive">{error}</p>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="border-b px-1 py-1.5 align-top">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => removeRow(entry.row.id)}
                        disabled={isSaving}
                        aria-label={`Remove row ${rowIndex + 1}`}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Button
          variant="ghost"
          className="mt-2 w-full border border-dashed"
          onClick={() => addRows(1)}
          disabled={isSaving}
        >
          <Plus className="mr-2 h-4 w-4" />
          Add row
        </Button>
      </div>

      <TowerSeriesDialog
        open={isSeriesOpen}
        onOpenChange={setIsSeriesOpen}
        columns={columns}
        existingTowerNos={usedTowerNos}
        existingLocationNos={usedLocationNos}
        onAdd={handleSeries}
      />
      <TowerPasteDialog open={isPasteOpen} onOpenChange={setIsPasteOpen} columns={columns} onPaste={handlePasteDialog} />
      <TowerImportDialog
        open={isImportOpen}
        onOpenChange={setIsImportOpen}
        onImported={() => router.push(towerProgressHref(mappingId, "towers"))}
      />
    </TowerProgressShell>
  );
}
