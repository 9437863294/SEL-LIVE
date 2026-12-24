"use client";

/**
 * A document for paper: a bar of controls only the screen shows, over a sheet of A4. The printed
 * indent and the RFQ comparison are drawn on it.
 *
 * Give a table's body the `print-rows` class to keep each of its rows on one page.
 */

import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

const PRINT_CSS = {
  portrait: "@page { size: A4 portrait; margin: 12mm; }",
  landscape: "@page { size: A4 landscape; margin: 10mm; }",
} as const;

export function PrintSheet({
  orientation = "portrait",
  controls,
  children,
}: {
  orientation?: keyof typeof PRINT_CSS;
  /** What to show on the document, beside the Print button. */
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-slate-100 print:min-h-0 print:bg-white">
      <style>{`${PRINT_CSS[orientation]}
@media print {
  html, body { background: #fff !important; }
  .print-rows > tr { break-inside: avoid; }
}`}</style>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-5 gap-y-2 border-b bg-card px-4 py-2.5 print:hidden">
        {controls}
        <Button type="button" className="ml-auto" onClick={() => window.print()}>
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
          Print
        </Button>
      </div>
      <div className="overflow-x-auto p-3 sm:p-6 print:overflow-visible print:p-0">
        <div
          className={cn(
            "keep-light mx-auto bg-white p-[12mm] text-slate-900 shadow print:w-auto print:p-0 print:text-black print:shadow-none",
            orientation === "portrait" ? "w-[210mm]" : "w-[297mm]",
          )}
        >
          {children}
        </div>
      </div>
    </main>
  );
}

/** One "show this on the paper" box of the bar. */
export function PrintOption({
  id,
  checked,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {children}
    </label>
  );
}

const optionKey = (name: string): string => `sel.pm.print.${name}`;

/** A choice made on this PC the last time, so a store that never prints rates is not asked each time. */
export function rememberedPrintOption(name: string): boolean {
  try {
    return window.localStorage.getItem(optionKey(name)) !== "off";
  } catch {
    // On the server, or with storage blocked: show it.
    return true;
  }
}

export function rememberPrintOption(name: string, checked: boolean): void {
  try {
    window.localStorage.setItem(optionKey(name), checked ? "on" : "off");
  } catch {
    // Not remembered; the box still works.
  }
}
