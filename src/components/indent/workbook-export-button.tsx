"use client";

/**
 * Downloads an Excel file with more than one sheet — a register and its line items, a comparison and
 * its terms. The one-sheet version every other register uses is `PmExportButton`.
 */

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { exportWorkbook, type ExcelSheet } from "@/lib/report-excel";

export function WorkbookExportButton({
  filename,
  build,
  disabled = false,
  label = "Export",
  size = "sm",
}: {
  /** Without the extension; anything a file name cannot hold is replaced. */
  filename: string;
  /** Runs on the click, so a long register is not mapped on every render. May read what is not on screen yet. */
  build: () => ExcelSheet[] | Promise<ExcelSheet[]>;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "default";
}) {
  const { toast } = useToast();
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const safeName = filename.replace(/[^\p{L}\p{N}.-]+/gu, "-").replace(/^-+|-+$/g, "") || "export";
      await exportWorkbook(`${safeName}.xlsx`, await build());
    } catch (error) {
      console.error("Project Management export failed:", error);
      toast({ title: "The file could not be made", description: "Please try again.", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      disabled={disabled || isExporting}
      onClick={() => void handleExport()}
    >
      {isExporting ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-4 w-4" aria-hidden="true" />
      )}
      {/* The theme hides it in a phone's filter bar, as it does for `PmExportButton`. */}
      <span className="pm-export-label ml-2">{label}</span>
    </Button>
  );
}
