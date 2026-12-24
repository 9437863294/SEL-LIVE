"use client";

/** Step 1 of the BOQ import: the file, chosen or dropped, and the two templates to start from. */

import { useRef, useState, type DragEvent } from "react";
import { AlertCircle, Download, FileSpreadsheet, Loader2 } from "lucide-react";
import { downloadBoqTemplate } from "@/components/project-management/boq/boq-import-workbook";
import { PmSectionHead } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { BoqColumnConfig } from "@/lib/project-management-boq-columns";
import { cn } from "@/lib/utils";

export function BoqImportUpload({
  columns,
  reading,
  error,
  onFile,
}: {
  columns: readonly BoqColumnConfig[];
  reading: boolean;
  /** Why the last file could not be used. */
  error: string | null;
  onFile: (file: File) => void;
}) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const [making, setMaking] = useState<"blank" | "sample" | null>(null);

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsOver(false);
    const file = event.dataTransfer.files[0];
    if (file && !reading) onFile(file);
  };

  const download = async (kind: "blank" | "sample") => {
    setMaking(kind);
    try {
      await downloadBoqTemplate(columns, kind === "sample");
    } catch (failure) {
      console.error("Failed to make the BOQ template:", failure);
      toast({ title: "The template could not be made", description: "Please try again.", variant: "destructive" });
    } finally {
      setMaking(null);
    }
  };

  const templateButton = (kind: "blank" | "sample", label: string) => (
    <Button
      type="button"
      variant="outline"
      className="w-full justify-start"
      disabled={making !== null}
      onClick={() => void download(kind)}
    >
      {making === kind ? (
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="mr-2 h-4 w-4" aria-hidden="true" />
      )}
      {label}
    </Button>
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <section className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5" aria-label="Choose the file">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setIsOver(true);
          }}
          onDragLeave={() => setIsOver(false)}
          onDrop={drop}
          className={cn(
            "flex flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors sm:py-12",
            isOver ? "border-violet-500 bg-violet-50" : "border-border",
          )}
        >
          <FileSpreadsheet className="mb-2 h-10 w-10 text-violet-600" aria-hidden="true" />
          <p className="font-medium">
            <span className="sm:hidden">Choose the BOQ workbook</span>
            <span className="hidden sm:inline">Drop the BOQ workbook here, or choose it</span>
          </p>
          <p className="text-sm text-muted-foreground">Excel .xlsx. Nothing is added until you have checked the lines.</p>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            aria-label="BOQ workbook"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Emptied, so the same file can be chosen again once it has been corrected.
              event.target.value = "";
              if (file) onFile(file);
            }}
          />
          <Button type="button" className="mt-3" disabled={reading} onClick={() => inputRef.current?.click()}>
            {reading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {reading ? "Reading the file…" : "Choose a file"}
          </Button>
        </div>
        {error ? (
          <p
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
          </p>
        ) : null}
      </section>

      <section className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
        <PmSectionHead
          title="Templates"
          info="Both hold this company’s BOQ columns and a sheet of instructions. Any other workbook works too: you choose which of its columns fills which field."
        />
        <div className="space-y-2">
          {templateButton("blank", "Blank template")}
          {templateButton("sample", "Template with sample rows")}
        </div>
      </section>
    </div>
  );
}
