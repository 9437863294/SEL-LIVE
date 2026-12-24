"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { exportWorkbook, type ExcelColumn } from "@/lib/report-excel";

/**
 * Downloads a register as an Excel file: the rows on screen after search and filters, all pages of
 * them. `build` runs on the click, so a long register is not mapped on every render. Dates go in as
 * `Date` with a `numFmt`, amounts and quantities as numbers — never as formatted text.
 */
export function PmExportButton({
  filename,
  sheetName,
  build,
  disabled = false,
  label = "Export",
}: {
  /** Without the extension; anything a file name cannot hold is replaced. */
  filename: string;
  sheetName: string;
  build: () => { columns: ExcelColumn[]; rows: Array<Record<string, unknown>> };
  disabled?: boolean;
  label?: string;
}) {
  const { toast } = useToast();
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const safeName = filename.replace(/[^\p{L}\p{N}.-]+/gu, "-").replace(/^-+|-+$/g, "") || "export";
      // Excel refuses sheet names over 31 characters or holding []:*?/\
      const safeSheet = sheetName.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet1";
      await exportWorkbook(`${safeName}.xlsx`, [{ name: safeSheet, ...build() }]);
    } catch (error) {
      console.error("Project Management export failed:", error);
      toast({ title: "The file could not be made", description: "Please try again.", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Button type="button" variant="outline" disabled={disabled || isExporting} onClick={() => void handleExport()}>
      {isExporting ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-4 w-4" aria-hidden="true" />
      )}
      {/* In a filter bar on a phone the icon stands alone, so the bar stays on one line. */}
      <span className="pm-export-label ml-2">{label}</span>
    </Button>
  );
}
