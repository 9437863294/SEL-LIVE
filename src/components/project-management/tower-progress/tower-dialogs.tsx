"use client";

/**
 * Tower master maintenance: the add/edit form, the bulk import, and the delete confirmation.
 *
 * The import is the one that matters. A tower schedule arrives as a client spreadsheet and nobody is
 * going to key 186 rows, so the flow is: pick the file, see exactly what will be created and what
 * will be skipped and why, then commit. Nothing is written until that preview has been seen — an
 * import that silently drops fourteen rows for a coordinate typo is worse than one that refuses.
 */

import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Copy,
  FileSpreadsheet,
  FileUp,
  GitFork,
  ListOrdered,
  Loader2,
  Upload,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { exportWorkbook } from "@/lib/report-excel";
import {
  TOWER_ACTIVITIES,
  formatCustomFieldValue,
  lineFollowsTowerNumbers,
  towerLabel,
  validateTowerDraft,
  type ProjectTower,
  type ProjectTowerDraft,
} from "@/lib/project-management-tower-progress";
import {
  detectDelimiter,
  parseDelimitedText,
  parseTowerImportRows,
  planTowerImportOrder,
  planTowerImportTopology,
  towerImportRecognisedColumns,
  towerImportTemplate,
  type TowerImportResult,
} from "@/lib/project-management-tower-import";
import {
  TOWER_CONCURRENT_UPDATE,
  TOWER_HAS_HISTORY,
  deleteTower,
  importTowers,
  newTowerIds,
  saveTower,
  updateTowerPlacement,
  type TowerPlacementChange,
} from "@/lib/project-management-tower-service";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useTowerProgress } from "./tower-progress-provider";

/* ── Add / edit ─────────────────────────────────────────────────────────────────────────────── */

const emptyDraft = (): ProjectTowerDraft => ({
  locationNo: "",
  towerNo: "",
  towerType: "",
  section: "",
  location: "",
  latitude: undefined,
  longitude: undefined,
  contractor: "",
  spanToNextM: undefined,
});

const draftOf = (tower: ProjectTower): ProjectTowerDraft => ({
  locationNo: tower.locationNo ?? "",
  towerNo: tower.towerNo,
  towerType: tower.towerType ?? "",
  section: tower.section ?? "",
  location: tower.location ?? "",
  latitude: tower.latitude,
  longitude: tower.longitude,
  contractor: tower.contractor ?? "",
  spanToNextM: tower.spanToNextM,
  // Not edited here, but an edit rewrites the tower's custom values whole — so they ride along.
  customFields: { ...tower.customFields },
});

/** Empty means "not recorded", which is different from zero — so a blank never becomes 0. */
const numberOrUndefined = (value: string): number | undefined => {
  const text = value.trim();
  if (!text) return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

export function TowerFormDialog({
  tower,
  open,
  onOpenChange,
  onSaved,
}: {
  tower: ProjectTower | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const { project, towers, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const [draft, setDraft] = useState<ProjectTowerDraft>(() => (tower ? draftOf(tower) : emptyDraft()));
  const [isSaving, setIsSaving] = useState(false);
  const [lastOpenKey, setLastOpenKey] = useState("");

  // Re-seeds when the dialog opens for a different tower, without an effect that would fight the
  // user's own edits on every render.
  const openKey = `${open}:${tower?.id ?? "new"}`;
  if (open && openKey !== lastOpenKey) {
    setLastOpenKey(openKey);
    setDraft(tower ? draftOf(tower) : emptyDraft());
  }

  const otherTowerNos = useMemo(
    () => towers.filter((entry) => entry.id !== tower?.id).map((entry) => entry.towerNo),
    [towers, tower?.id],
  );

  const otherLocationNos = useMemo(
    () =>
      towers
        .filter((entry) => entry.id !== tower?.id)
        .map((entry) => entry.locationNo ?? "")
        .filter(Boolean),
    [towers, tower?.id],
  );

  const errors = useMemo(
    () => validateTowerDraft(draft, otherTowerNos, undefined, otherLocationNos),
    [draft, otherTowerNos, otherLocationNos],
  );

  const set = <K extends keyof ProjectTowerDraft>(key: K, value: ProjectTowerDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const handleSave = async () => {
    if (!project || !actor) return;
    if (errors.length) {
      toast({ title: "Complete the tower", description: errors[0].message, variant: "destructive" });
      return;
    }
    setIsSaving(true);
    try {
      await saveTower(project, draft, actor, tower ?? undefined);
      toast({ title: `Tower ${draft.towerNo} ${tower ? "updated" : "added"}` });
      onOpenChange(false);
      await reload();
      onSaved?.();
    } catch (error) {
      console.error("Failed to save the tower:", error);
      const concurrent = error instanceof Error && error.message === TOWER_CONCURRENT_UPDATE;
      toast({
        title: concurrent ? "This tower changed" : "Could not save the tower",
        description: concurrent
          ? "Another user updated or removed it. Refresh the register before editing again."
          : undefined,
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (isSaving ? undefined : onOpenChange(next))}>
      <DialogContent
        className={cn(PM_DIALOG.content, "sm:max-h-[90dvh] sm:max-w-2xl sm:overflow-y-auto")}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>{tower ? `Edit ${tower.towerNo}` : "Add tower"}</DialogTitle>
          <DialogDescription>
            {tower
              ? "Editing tower details never changes recorded progress or photographs."
              : `A tower starts with all ${TOWER_ACTIVITIES.length} activities Not Started.`}
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="tower-location-no">Tower Location No</Label>
              <Input
                id="tower-location-no"
                value={draft.locationNo ?? ""}
                onChange={(event) => set("locationNo", event.target.value)}
                maxLength={20}
                placeholder="12"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-no">Tower number *</Label>
              <Input
                id="tower-no"
                value={draft.towerNo}
                onChange={(event) => set("towerNo", event.target.value)}
                maxLength={40}
                placeholder="T-037"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-type">Tower type</Label>
              <Input
                id="tower-type"
                value={draft.towerType ?? ""}
                onChange={(event) => set("towerType", event.target.value)}
                maxLength={60}
                placeholder="DA+3"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-section">Section</Label>
              <Input
                id="tower-section"
                value={draft.section ?? ""}
                onChange={(event) => set("section", event.target.value)}
                maxLength={80}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-location">Location</Label>
              <Input
                id="tower-location"
                value={draft.location ?? ""}
                onChange={(event) => set("location", event.target.value)}
                maxLength={160}
                placeholder="Village ABC"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-lat">Latitude</Label>
              <Input
                id="tower-lat"
                type="number"
                step="0.000001"
                value={draft.latitude ?? ""}
                onChange={(event) => set("latitude", numberOrUndefined(event.target.value))}
                placeholder="20.345600"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-lon">Longitude</Label>
              <Input
                id="tower-lon"
                type="number"
                step="0.000001"
                value={draft.longitude ?? ""}
                onChange={(event) => set("longitude", numberOrUndefined(event.target.value))}
                placeholder="85.456700"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-contractor">Contractor</Label>
              <Input
                id="tower-contractor"
                value={draft.contractor ?? ""}
                onChange={(event) => set("contractor", event.target.value)}
                maxLength={120}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tower-span">Span to next tower (m)</Label>
              <Input
                id="tower-span"
                type="number"
                min={0}
                step={1}
                value={draft.spanToNextM ?? ""}
                onChange={(event) => set("spanToNextM", numberOrUndefined(event.target.value))}
              />
              <p className="text-xs text-muted-foreground">
                Turns strung spans into kilometres on the progress reports.
              </p>
            </div>
          </div>

          {errors.length ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Fix before saving</AlertTitle>
              <AlertDescription>{errors[0].message}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <Button onClick={() => void handleSave()} disabled={isSaving || errors.length > 0}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {tower ? "Save changes" : "Add tower"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── Delete ─────────────────────────────────────────────────────────────────────────────────── */

export function TowerDeleteDialog({
  tower,
  onOpenChange,
  onDeleted,
}: {
  tower: ProjectTower | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const { project, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!project || !actor || !tower) return;
    setIsDeleting(true);
    try {
      await deleteTower(project, tower, actor);
      toast({ title: `Tower ${tower.towerNo} removed` });
      onOpenChange(false);
      await reload();
      onDeleted?.();
    } catch (error) {
      const hasHistory = error instanceof Error && error.message === TOWER_HAS_HISTORY;
      if (!hasHistory) console.error("Failed to delete the tower:", error);
      toast({
        title: hasHistory ? "This tower holds recorded progress" : "Could not remove the tower",
        description: hasHistory
          ? "Its progress updates and photographs are somebody's evidence of work done. Remove those from the tower's timeline first, one at a time."
          : undefined,
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={Boolean(tower)} onOpenChange={(open) => !open && onOpenChange(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove tower {tower ? towerLabel(tower) : ""}?</AlertDialogTitle>
          <AlertDialogDescription>
            The tower leaves the register and every report. This is only possible while it holds no
            recorded progress; its audit-log entry remains either way.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              void handleDelete();
            }}
            disabled={isDeleting}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ── Import ─────────────────────────────────────────────────────────────────────────────────── */

/** Reads an .xlsx into a string grid. exceljs is loaded on demand — it is a large dependency and
 *  only this dialog needs it, so it stays out of the module's route chunks. */
async function readWorkbookRows(file: File): Promise<string[][]> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  sheet.eachRow((row) => {
    // exceljs row values are 1-based with a leading hole, and a cell can hold a formula object or a
    // rich-text run rather than a scalar — both flatten to their visible text here.
    const values = (row.values as unknown[]).slice(1);
    rows.push(
      values.map((value) => {
        if (value === null || value === undefined) return "";
        if (typeof value === "object") {
          const cell = value as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> };
          if (Array.isArray(cell.richText)) return cell.richText.map((run) => run.text ?? "").join("");
          if (cell.text !== undefined) return String(cell.text);
          if (cell.result !== undefined) return String(cell.result);
          return "";
        }
        return String(value);
      }),
    );
  });
  return rows;
}

export function TowerImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: () => void;
}) {
  const { project, towers, settings, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  /** The project's field control and own tower fields: extra columns, renamed headings, requirements. */
  const importConfig = useMemo(
    () => ({ fieldControl: settings.fieldControl, towerFields: settings.towerFields }),
    [settings.fieldControl, settings.towerFields],
  );
  const ownFields = useMemo(
    () => settings.towerFields.filter((field) => field.enabled),
    [settings.towerFields],
  );
  const [result, setResult] = useState<TowerImportResult | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const existingTowerNos = useMemo(() => towers.map((tower) => tower.towerNo), [towers]);
  const existingLocationNos = useMemo(
    () => towers.map((tower) => tower.locationNo ?? "").filter(Boolean),
    [towers],
  );

  const reset = () => {
    setFileName("");
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setIsParsing(true);
    setResult(null);
    setFileName(file.name);
    try {
      const isExcel = /\.xlsx?$/i.test(file.name);
      const rows = isExcel
        ? await readWorkbookRows(file)
        : await file.text().then((text) => parseDelimitedText(text, detectDelimiter(text)));
      setResult(parseTowerImportRows(rows, existingTowerNos, importConfig, existingLocationNos));
    } catch (error) {
      console.error("Failed to read the tower schedule:", error);
      toast({
        title: "Could not read the file",
        description: "Save it as .xlsx or .csv and try again.",
        variant: "destructive",
      });
      reset();
    } finally {
      setIsParsing(false);
    }
  };

  const handleTemplate = async () => {
    const template = towerImportTemplate(importConfig);
    await exportWorkbook("tower-import-template.xlsx", [
      {
        name: "Towers",
        columns: template.headers.map((header) => ({
          header,
          key: header,
          width: Math.max(14, header.length + 4),
        })),
        rows: [
          Object.fromEntries(
            template.headers.map((header, index) => [header, template.sample[index] ?? ""]),
          ),
        ],
      },
    ]);
  };

  // Where the file puts towers on the line: a whole schedule is the line, in the file's order (the
  // user, 2026-12-14: "it should be as i upload"); extra towers go after the last one.
  const order = useMemo(() => (result ? planTowerImportOrder(result, towers) : null), [result, towers]);
  // The new towers' ids, made before they are written so the file's strings can name them.
  const newIds = useMemo(
    () => (result && project ? newTowerIds(project, result.towers.length) : []),
    [result, project],
  );
  // Where the strings go (2026-12-15): a tower named again branches, a bay ends a branch.
  const topology = useMemo(
    () => (result && order ? planTowerImportTopology(result, towers, { ids: newIds, order }) : null),
    [result, order, towers, newIds],
  );
  // Towers already on the project that move, become bays or string somewhere new — one change each.
  const placements = useMemo(() => {
    const byId = new Map<string, TowerPlacementChange>();
    order?.moves.forEach((move) => byId.set(move.id, { id: move.id, sequence: move.sequence }));
    topology?.updates.forEach((update) =>
      byId.set(update.id, {
        ...(byId.get(update.id) ?? { id: update.id }),
        ...(update.kind ? { kind: update.kind } : {}),
        ...(update.spansTo !== undefined ? { spansTo: update.spansTo } : {}),
      }),
    );
    return [...byId.values()];
  }, [order, topology]);
  const moveCount = placements.length;
  const createCount = result?.towers.length ?? 0;
  const branchCount = (topology?.spansTo.filter((links) => (links?.length ?? 0) > 1).length ?? 0) +
    (topology?.updates.filter((update) => (update.spansTo?.length ?? 0) > 1).length ?? 0);
  const bayCount =
    (result?.towers.filter((tower) => tower.kind === "bay").length ?? 0) +
    (topology?.updates.filter((update) => update.kind === "bay").length ?? 0);

  const handleImport = async () => {
    if (!project || !actor || !result || !order || !topology || (!createCount && !moveCount)) return;
    setIsImporting(true);
    try {
      const written = createCount
        ? await importTowers(
            project,
            result.towers.map((tower, index) => ({
              ...tower,
              sequence: order.sequences[index],
              ...(topology.spansTo[index] ? { spansTo: topology.spansTo[index] } : {}),
            })),
            actor,
            { ids: newIds },
          )
        : 0;
      const moved = moveCount ? await updateTowerPlacement(project, placements, actor) : 0;
      toast({
        title: written
          ? `${written} tower${written === 1 ? "" : "s"} imported`
          : `${moved} tower${moved === 1 ? "" : "s"} put as the file has them`,
        description:
          [
            written && moved ? `${moved} already on the project put as the file has them.` : "",
            result.duplicates.length ? "Towers already on the project kept their progress and details." : "",
          ]
            .filter(Boolean)
            .join(" ") || undefined,
      });
      reset();
      onOpenChange(false);
      await reload();
      onImported?.();
    } catch (error) {
      console.error("Failed to import towers:", error);
      toast({
        title: "The import did not finish",
        description: "Some towers may have been created. Reload the register before retrying.",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isImporting) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        className={cn(PM_DIALOG.content, "sm:max-h-[92dvh] sm:max-w-4xl sm:overflow-y-auto")}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Import tower schedule</DialogTitle>
          <DialogDescription>
            Load the client&apos;s schedule as .xlsx or .csv. Column order does not matter — headings are
            matched by name.
          </DialogDescription>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,text/csv"
              className="hidden"
              onChange={(event) => void handleFile(event.target.files?.[0])}
            />
            <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={isParsing}>
              {isParsing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
              Choose file
            </Button>
            <Button variant="ghost" onClick={() => void handleTemplate()}>
              <FileSpreadsheet className="mr-2 h-4 w-4" />
              Download template
            </Button>
            {fileName ? (
              <span className="max-w-full truncate text-sm text-muted-foreground">{fileName}</span>
            ) : null}
          </div>

          <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Recognised columns</p>
            <p className="mt-1">{towerImportRecognisedColumns(importConfig).join(" · ")}</p>
          </div>

          {result ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">
                  {result.towers.length} to create
                </Badge>
                {result.duplicates.length ? (
                  <Badge variant="warning">
                    {result.duplicates.length} already in project
                  </Badge>
                ) : null}
                {result.issues.length ? (
                  <Badge variant="danger">{result.issues.length} rejected</Badge>
                ) : null}
                {result.unmappedHeadings.length ? (
                  <Badge variant="outline">
                    Ignored columns: {result.unmappedHeadings.join(", ")}
                  </Badge>
                ) : null}
              </div>

              {result.issues.length ? (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>These rows will not be imported</AlertTitle>
                  <AlertDescription>
                    <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto text-xs">
                      {result.issues.map((issue) => (
                        <li key={`${issue.row}-${issue.message}`}>
                          Row {issue.row}
                          {issue.towerNo ? ` (${issue.towerNo})` : ""}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}

              {result.duplicates.length ? (
                <Alert>
                  <Copy className="h-4 w-4" />
                  <AlertTitle>{result.duplicates.length} already exist and will be skipped</AlertTitle>
                  <AlertDescription className="text-xs">
                    {result.duplicates
                      .slice(0, 25)
                      .map((duplicate) => duplicate.towerNo)
                      .join(", ")}
                    {result.duplicates.length > 25 ? ` and ${result.duplicates.length - 25} more` : ""}
                    . Their details, recorded progress and photographs are left untouched
                    {moveCount ? `; ${moveCount} of them move to their place in this file's order` : ""}.
                  </AlertDescription>
                </Alert>
              ) : null}

              {/* Where the towers will stand on the line, and where the strings go. */}
              {order && (createCount || moveCount) ? (
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p className="flex items-start gap-1.5">
                    <ListOrdered className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {order.wholeSchedule
                      ? "The line will follow this file's order, row by row."
                      : lineFollowsTowerNumbers(towers)
                        ? "The new towers take their place on the line by their numbers."
                        : "The new towers go after the line's last tower, in this file's order. To change the order of the whole line, import the complete schedule in the order you want."}
                  </p>
                  {result.continues.length || bayCount || branchCount ? (
                    <p className="flex items-start gap-1.5">
                      <GitFork className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {[
                        bayCount ? `${bayCount} bay${bayCount === 1 ? "" : "s"} — strings end on them` : "",
                        branchCount ? `${branchCount} tower${branchCount === 1 ? " strings" : "s string"} to more than one` : "",
                        ...result.continues.map((entry) => `row ${entry.row}: ${entry.message}`),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      .
                    </p>
                  ) : null}
                </div>
              ) : null}

              {result.towers.length ? (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground sm:hidden">
                    Swipe sideways to see all columns
                  </p>
                  {/* This box scrolls both ways; the kit Table's own wrapper is made visible so the
                      header and the tower column pin to it rather than to a box that never scrolls. */}
                  <div className="max-h-72 overflow-auto rounded-md border">
                    <Table className="min-w-[640px]" containerClassName="overflow-visible">
                      <TableHeader className="sticky top-0 z-20 bg-slate-100">
                        <TableRow>
                          {/* The first column is pinned: Loc No when the sheet has one, else Tower. */}
                          {result.columnMap.locationNo ? (
                            <TableHead className="sticky left-0 z-20 whitespace-nowrap bg-slate-100">Loc No</TableHead>
                          ) : null}
                          <TableHead
                            className={cn(!result.columnMap.locationNo && "sticky left-0 z-20 bg-slate-100")}
                          >
                            Tower
                          </TableHead>
                          <TableHead>Type</TableHead>
                          <TableHead>Section</TableHead>
                          <TableHead>Location</TableHead>
                          <TableHead>GPS</TableHead>
                          <TableHead>Contractor</TableHead>
                          <TableHead className="text-right">Span (m)</TableHead>
                          {ownFields.map((field) =>
                            result.customColumnMap[field.id] ? (
                              <TableHead key={field.id} className="whitespace-nowrap">
                                {field.label}
                              </TableHead>
                            ) : null,
                          )}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {result.towers.map((tower) => (
                          <TableRow key={tower.towerNo}>
                            {result.columnMap.locationNo ? (
                              <TableCell className="sticky left-0 z-10 bg-background font-medium tabular-nums">
                                {tower.locationNo || "—"}
                              </TableCell>
                            ) : null}
                            <TableCell
                              className={cn(
                                "font-medium",
                                !result.columnMap.locationNo && "sticky left-0 z-10 bg-background",
                              )}
                            >
                              {tower.towerNo}
                            </TableCell>
                            <TableCell>{tower.towerType || "—"}</TableCell>
                            <TableCell>{tower.section || "—"}</TableCell>
                            <TableCell>{tower.location || "—"}</TableCell>
                            <TableCell>
                              {tower.latitude !== undefined && tower.longitude !== undefined
                                ? `${tower.latitude.toFixed(4)}, ${tower.longitude.toFixed(4)}`
                                : "—"}
                            </TableCell>
                            <TableCell>{tower.contractor || "—"}</TableCell>
                            <TableCell className="text-right tabular-nums">{tower.spanToNextM ?? "—"}</TableCell>
                            {ownFields.map((field) =>
                              result.customColumnMap[field.id] ? (
                                <TableCell key={field.id}>
                                  {formatCustomFieldValue(field, tower.customFields?.[field.id]) || "—"}
                                </TableCell>
                              ) : null,
                            )}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isImporting}>
            Cancel
          </Button>
          <Button
            onClick={() => void handleImport()}
            disabled={isImporting || (!createCount && !moveCount)}
          >
            {isImporting ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : createCount ? (
              <Upload className="mr-2 h-4 w-4" />
            ) : (
              <ListOrdered className="mr-2 h-4 w-4" />
            )}
            {createCount || !moveCount
              ? `Import ${createCount} tower${createCount === 1 ? "" : "s"}`
              : `Put ${moveCount} tower${moveCount === 1 ? "" : "s"} in this order`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
