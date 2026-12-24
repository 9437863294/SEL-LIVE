"use client";

/**
 * A manufacturing clearance or an inspection call on paper, on the company letterhead, to send to the
 * vendor, the client or the inspecting agency.
 *
 * A figure nobody knows yet is left blank, never shown as zero: the sheet goes along to the vendor's
 * works and is filled in there by hand.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, FileX2, type LucideIcon } from "lucide-react";
import { PrintSheet } from "@/components/indent/print-sheet";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { McPageShell } from "@/components/mc/mc-page-shell";
import { pageGate, type GateProject } from "@/components/mc/page-gate";
import type { ProjectLoad } from "@/components/mc/use-project-load";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import {
  LetterheadPage,
  PrintedOnLine,
  SignatureBlock,
  type LetterheadMeta,
} from "@/components/shared/company-letterhead";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { cleanText, sumByUnit } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/* ── The paper ──────────────────────────────────────────────────────────────────────────────── */

export interface PaperLine {
  id: string;
  poNumber: string;
  itemDescription: string;
  unit: string;
  boqItemId?: string;
}

export interface PaperFigure<T> {
  heading: string;
  /** Null while it is not known: its box is left empty to write in. */
  of: (line: T) => number | null;
}

const HEAD = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const CELL = "border border-slate-500 px-1.5 py-1 align-top";
const NUMBER = "whitespace-nowrap text-right tabular-nums";

export function PrintedPaper<T extends PaperLine>({
  title,
  standing,
  notValid,
  meta,
  lines,
  boqSlNos,
  figures,
  remarksOf,
  signatures,
  children,
}: {
  title: string;
  /** Said under the title: how far the document has come. */
  standing?: string;
  /** Boxed across the sheet of a document nobody may act on. */
  notValid?: string;
  meta: LetterheadMeta[];
  lines: readonly T[];
  /** The client's item numbers, by BOQ item id. */
  boqSlNos: ReadonlyMap<string, string>;
  figures: readonly PaperFigure<T>[];
  /** Adds a last column for what was said about each line. */
  remarksOf?: (line: T) => string;
  signatures: string[];
  /** What follows the lines. */
  children?: ReactNode;
}) {
  const boqSlNo = (line: T) => boqSlNos.get(line.boqItemId ?? "") ?? "";
  const hasBoqSlNo = lines.some(boqSlNo);
  // One order is named once at the top; several need naming on every line.
  const showsOrder = new Set(lines.map((line) => line.poNumber)).size > 1;
  const isBlank = (line: T) => figures.some((figure) => figure.of(line) === null);
  // One total for each unit: tonnes and numbers do not add up to anything.
  const units = lines.length > 1 ? sumByUnit(lines.map((line) => ({ unit: line.unit, qty: 0 }))) : [];
  const totalOf = (figure: PaperFigure<T>, unit: string): string => {
    const known = lines.map((line) => ({ unit: line.unit, qty: figure.of(line) }));
    const inUnit = known.filter((entry) => cleanText(entry.unit).toLowerCase() === cleanText(unit).toLowerCase());
    if (inUnit.some((entry) => entry.qty === null)) return "";
    return formatQuantity(inUnit.reduce((sum, entry) => sum + (entry.qty ?? 0), 0));
  };

  return (
    <LetterheadPage title={title} subtitle={standing} meta={meta}>
      {notValid ? (
        <p className="mt-3 border-2 border-slate-900 py-1 text-center text-sm font-bold uppercase">{notValid}</p>
      ) : null}
      <table className="mt-4 w-full border-collapse text-[9pt]">
        <thead>
          <tr>
            <th className={cn(HEAD, "w-8")}>Sl.</th>
            {hasBoqSlNo ? <th className={HEAD}>BOQ SL No</th> : null}
            {showsOrder ? <th className={HEAD}>Purchase order</th> : null}
            <th className={HEAD}>Description</th>
            <th className={HEAD}>Unit</th>
            {figures.map((figure) => (
              <th key={figure.heading} className={cn(HEAD, "text-right")}>
                {figure.heading}
              </th>
            ))}
            {remarksOf ? <th className={cn(HEAD, "w-[24%]")}>Remarks</th> : null}
          </tr>
        </thead>
        <tbody className="print-rows">
          {lines.map((line, index) => (
            // A line still to be filled in gets the height of a line of handwriting.
            <tr key={line.id} className={cn(isBlank(line) && "h-9")}>
              <td className={cn(CELL, "tabular-nums")}>{index + 1}</td>
              {hasBoqSlNo ? <td className={CELL}>{boqSlNo(line) || "—"}</td> : null}
              {showsOrder ? <td className={cn(CELL, "break-words")}>{line.poNumber || "—"}</td> : null}
              <td className={cn(CELL, "break-words")}>{line.itemDescription || "—"}</td>
              <td className={CELL}>{line.unit || "—"}</td>
              {figures.map((figure) => {
                const value = figure.of(line);
                return (
                  <td key={figure.heading} className={cn(CELL, NUMBER)}>
                    {value === null ? "" : formatQuantity(value)}
                  </td>
                );
              })}
              {remarksOf ? (
                <td className={cn(CELL, "whitespace-pre-wrap break-words")}>{remarksOf(line)}</td>
              ) : null}
            </tr>
          ))}
          {units.map(({ unit }) => (
            <tr key={unit} className="font-semibold">
              <td className={cn(CELL, "text-right")} colSpan={2 + Number(hasBoqSlNo) + Number(showsOrder)}>
                Total
              </td>
              <td className={CELL}>{unit || "—"}</td>
              {figures.map((figure) => (
                <td key={figure.heading} className={cn(CELL, NUMBER)}>
                  {totalOf(figure, unit)}
                </td>
              ))}
              {remarksOf ? <td className={CELL} /> : null}
            </tr>
          ))}
        </tbody>
      </table>
      {children}
      <SignatureBlock className="break-inside-avoid" labels={signatures} />
      <PrintedOnLine className="mt-4" />
    </LetterheadPage>
  );
}

/** "Remarks: …" under the lines; nothing when there is nothing to say. */
export function PaperNote({ label, children }: { label: string; children: string | undefined }) {
  const text = cleanText(children);
  if (!text) return null;
  return (
    <p className="mt-3 whitespace-pre-wrap break-words text-[9pt]">
      <span className="font-semibold">{label}: </span>
      {text}
    </p>
  );
}

/* ── The page around it ─────────────────────────────────────────────────────────────────────── */

/**
 * Reads the document, offers to print it as soon as it is on the page, and says so when it cannot be
 * shown. The screen's own bar is not part of the paper.
 */
export function PrintPage<Copy>({
  noun,
  icon,
  registerTitle,
  registerHref,
  isAuthLoading,
  allowed,
  project,
  load,
  fileName,
  controls,
  children,
}: {
  /** "inspection call". */
  noun: string;
  icon: LucideIcon;
  registerTitle: string;
  registerHref: string;
  isAuthLoading: boolean;
  allowed: boolean;
  project: GateProject;
  /** `copy` is null when the document is no longer there. */
  load: ProjectLoad<{ copy: Copy | null }>;
  /** Offered as the file name by "Save as PDF". */
  fileName: (copy: Copy) => string;
  /** Beside the Print button: what to show on the paper. */
  controls?: ReactNode;
  children: (copy: Copy) => ReactNode;
}) {
  const { loading: isLetterheadLoading } = useCompanyProfile();
  const copy = load.data?.copy ?? null;
  usePrintOnce(copy !== null && !isLetterheadLoading, copy === null ? "" : fileName(copy));

  const header = <PageHeader title={`Print ${noun}`} icon={icon} backHref={registerHref} backLabel={registerTitle} />;
  const skeleton = <Skeleton className="mx-auto h-[80vh] w-full max-w-[210mm]" aria-label="Loading" />;
  const gate = pageGate({
    header,
    isAuthLoading,
    allowed,
    permission: `print ${noun}s`,
    project,
    purpose: `print its ${noun}s`,
    skeleton,
  });
  if (gate) return gate;
  if (copy === null) {
    return (
      <McPageShell>
        {header}
        {load.error ? (
          <PmLoadError
            message={`The ${noun} could not be read. ${load.error}`}
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : load.data ? (
          <PmStateCard
            icon={FileX2}
            title={`This ${noun} is no longer there`}
            text="It may have been deleted since the register was opened."
          />
        ) : (
          skeleton
        )}
      </McPageShell>
    );
  }

  return (
    <PrintSheet
      controls={
        <>
          <Button asChild variant="outline">
            <Link href={registerHref}>
              <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
              {registerTitle}
            </Link>
          </Button>
          {controls}
        </>
      }
    >
      {children(copy)}
    </PrintSheet>
  );
}
