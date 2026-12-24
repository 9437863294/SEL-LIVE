"use client";

/**
 * Importing a BOQ from Excel: choose the file, match its columns, look at what will happen to every
 * row, add the new lines. Nothing is written before the last step is confirmed, and a line the BOQ
 * holds already is never changed. The rules are in `project-management-boq-import.ts`.
 */

import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Check, ChevronRight, UploadCloud } from "lucide-react";
import { BoqImportCheck, BoqImportDone } from "@/components/project-management/boq/boq-import-check";
import { BoqImportColumns } from "@/components/project-management/boq/boq-import-columns";
import { BoqImportUpload } from "@/components/project-management/boq/boq-import-upload";
import {
  BoqWorkbookError,
  openBoqWorkbook,
  type BoqWorkbook,
} from "@/components/project-management/boq/boq-import-workbook";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import {
  useBoqImport,
  type BoqImportOutcome,
  type BoqImportTarget,
} from "@/components/project-management/boq/use-boq-import";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { SettingsLeaveGuard } from "@/components/project-management/settings-unsaved";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  boqImportFields,
  checkBoqRows,
  matchBoqColumns,
  readBoqSheet,
  type BoqColumnMap,
  type BoqImportRow,
  type BoqSheetData,
} from "@/lib/project-management-boq-import";
import { cn } from "@/lib/utils";

const STEPS = ["File", "Columns", "Check", "Done"] as const;
type Step = (typeof STEPS)[number];

function Steps({ current }: { current: Step }) {
  const active = STEPS.indexOf(current);
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Steps of the import">
      {STEPS.map((step, index) => (
        <li key={step} className="flex items-center gap-1.5" aria-current={index === active ? "step" : undefined}>
          {index > 0 ? <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> : null}
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium",
              index === active && "bg-primary text-primary-foreground",
              index < active && "bg-emerald-100 text-emerald-700",
              index > active && "bg-muted text-muted-foreground",
            )}
          >
            {index < active ? <Check className="h-3 w-3" aria-hidden="true" /> : `${index + 1}.`} {step}
            {index < active ? <span className="sr-only"> finished</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

function ImportSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading the import">
      <Skeleton className="h-6 w-64 rounded-full" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </div>
    </div>
  );
}

/** A sheet as it is being read: its lines, and which of its columns fills which field. */
interface OpenSheet {
  index: number;
  headerRow: number;
  data: BoqSheetData;
  map: BoqColumnMap;
}

const plainReason = (failure: unknown, otherwise: string): string =>
  failure instanceof BoqRefusal || failure instanceof BoqWorkbookError ? failure.message : otherwise;

function ImportSteps({
  importer,
  target,
  onBusy,
}: {
  importer: ReturnType<typeof useBoqImport>;
  target: BoqImportTarget;
  /** Lines are being written: leaving now would lose the outcome. */
  onBusy: (busy: boolean) => void;
}) {
  const { toast } = useToast();
  const fields = useMemo(() => boqImportFields(target.columns), [target.columns]);
  const [step, setStep] = useState<Step>("File");
  const [book, setBook] = useState<BoqWorkbook | null>(null);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [rows, setRows] = useState<BoqImportRow[]>([]);
  const [outcome, setOutcome] = useState<BoqImportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  /** 0 to 1 while lines are being written. */
  const [progress, setProgress] = useState<number | null>(null);
  /** Set at the press itself: a second press comes before the button is drawn disabled. */
  const running = useRef(false);

  const openSheet = (from: BoqWorkbook, index: number, headerRow = from.sheets[index].headerRow) => {
    const data = readBoqSheet(from.sheets[index].sheet, headerRow);
    setSheet({ index, headerRow, data, map: matchBoqColumns(data.headers, fields) });
  };

  const openFile = async (file: File) => {
    if (running.current) return;
    running.current = true;
    setReading(true);
    setError(null);
    try {
      const next = await openBoqWorkbook(file, fields);
      setBook(next);
      openSheet(next, next.best);
      setStep("Columns");
    } catch (failure) {
      if (!(failure instanceof BoqWorkbookError)) console.error("Failed to read the BOQ workbook:", failure);
      setError(plainReason(failure, `“${file.name}” could not be read. Open it in Excel, save it again and choose the new file.`));
    } finally {
      running.current = false;
      setReading(false);
    }
  };

  const startOver = () => {
    setBook(null);
    setSheet(null);
    setRows([]);
    setOutcome(null);
    setError(null);
    setStep("File");
  };

  const check = async () => {
    if (!sheet || running.current) return;
    running.current = true;
    setReading(true);
    setError(null);
    try {
      const existing = await importer.readHeld();
      setRows(
        checkBoqRows({
          rows: sheet.data.rows,
          headers: sheet.data.headers,
          columns: target.columns,
          map: sheet.map,
          projectName: target.projectName,
          existing,
        }),
      );
      setStep("Check");
    } catch (failure) {
      console.error("Failed to check the BOQ rows:", failure);
      setError(
        "The lines already in the BOQ could not be read, so the file cannot be checked against them. Check your connection, then try again.",
      );
    } finally {
      running.current = false;
      setReading(false);
    }
  };

  const add = async (wanted: readonly BoqImportRow[], before?: BoqImportOutcome) => {
    if (!book || !sheet || running.current) return;
    running.current = true;
    onBusy(true);
    setProgress(0);
    setError(null);
    try {
      const result = await importer.addRows(wanted, book.fileName, setProgress);
      const next: BoqImportOutcome = {
        ...result,
        added: result.added + (before?.added ?? 0),
        addedByOthers: result.addedByOthers + (before?.addedByOthers ?? 0),
      };
      setOutcome(next);
      setStep("Done");
      const newRows = rows.filter((row) => row.verdict === "new").length;
      importer.logImport({
        fileName: book.fileName,
        sheet: book.sheets[sheet.index].name,
        totalRows: rows.length,
        importedRows: result.added,
        skippedRows: rows.length - newRows + next.addedByOthers,
        failedRows: next.failed.length,
        columnMap: sheet.map,
      });
      const lines = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "line" : "lines"}`;
      if (next.failed.length) {
        const isOne = next.failed.length === 1;
        toast({
          title: `${lines(next.failed.length)} not added`,
          description: `${isOne ? "It" : "They"} could not be saved. You can try ${isOne ? "it" : "them"} again.`,
          variant: "destructive",
        });
      } else if (next.added) {
        toast({ title: "BOQ imported", description: `${lines(next.added)} added.` });
      } else {
        toast({ title: "Nothing was added", description: "Every line was in the BOQ already." });
      }
    } catch (failure) {
      if (!(failure instanceof BoqRefusal)) console.error("Failed to import the BOQ:", failure);
      setError(plainReason(failure, "The lines could not be added. Check your connection, then try again."));
    } finally {
      running.current = false;
      onBusy(false);
      setProgress(null);
    }
  };

  return (
    <>
      <SettingsLeaveGuard when={step === "Columns" || step === "Check" || Boolean(outcome?.failed.length)} />
      <Steps current={step} />
      {step === "File" || !book || !sheet ? (
        <BoqImportUpload
          columns={target.columns}
          reading={reading}
          error={error}
          onFile={(file) => void openFile(file)}
        />
      ) : step === "Columns" ? (
        <>
          {error ? <PmLoadError message={error} onRetry={() => void check()} retrying={reading} /> : null}
          <BoqImportColumns
            book={book}
            sheetIndex={sheet.index}
            headerRow={sheet.headerRow}
            data={sheet.data}
            fields={fields}
            map={sheet.map}
            checking={reading}
            onSheet={(index) => openSheet(book, index)}
            onHeaderRow={(headerRow) => openSheet(book, sheet.index, headerRow)}
            onMap={(key, header) => setSheet({ ...sheet, map: { ...sheet.map, [key]: header } })}
            onMatchAgain={() => setSheet({ ...sheet, map: matchBoqColumns(sheet.data.headers, fields) })}
            onOtherFile={startOver}
            onCheck={() => void check()}
          />
        </>
      ) : step === "Check" || !outcome ? (
        <BoqImportCheck
          rows={rows}
          headers={sheet.data.headers}
          fileName={book.fileName}
          map={sheet.map}
          columns={target.columns}
          projectName={target.projectName}
          progress={progress}
          error={error}
          onBack={() => {
            setError(null);
            setStep("Columns");
          }}
          // Not awaited: the question closes and the progress shows on the page.
          onImport={() => void add(rows.filter((row) => row.verdict === "new"))}
        />
      ) : (
        <BoqImportDone
          outcome={outcome}
          rows={rows}
          headers={sheet.data.headers}
          fileName={book.fileName}
          mappingId={target.mappingId}
          retrying={progress !== null}
          error={error}
          onRetry={() => void add(outcome.failed, outcome)}
          onOtherFile={startOver}
        />
      )}
    </>
  );
}

function ImportBoq({ mappingId }: { mappingId: string }) {
  const { toast } = useToast();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canImport = can("Import", "Project Management.BOQ");
  const importer = useBoqImport({ mappingId, enabled: !isAuthLoading && canImport });
  const [isWriting, setIsWriting] = useState(false);
  const back = useBackNavigation(`/project-management/boq?project=${encodeURIComponent(mappingId)}`, {
    fallbackLabel: "Back to BOQ",
  });

  const goBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isWriting) {
      event.preventDefault();
      toast({ title: "The lines are still being added", description: "Wait until it finishes, then leave the page." });
      return;
    }
    back.onClick(event);
  };

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader title="Import BOQ" icon={UploadCloud} backHref={back.href} backLabel={back.label} onBackClick={goBack} />
      {isAuthLoading ? (
        <ImportSkeleton />
      ) : !canImport ? (
        <PmAccessDenied what="import BOQ lines" />
      ) : !mappingId ? (
        <PmSelectProject what="import its BOQ" />
      ) : importer.error ? (
        <PmLoadError message={importer.error} onRetry={importer.retry} retrying={importer.isRetrying} />
      ) : !importer.target ? (
        <ImportSkeleton />
      ) : (
        <ImportSteps importer={importer} target={importer.target} onBusy={setIsWriting} />
      )}
    </main>
  );
}

export default function ImportBoqPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // Another project starts again, with no file chosen for the one before it.
  return <ImportBoq key={mappingId} mappingId={mappingId} />;
}
