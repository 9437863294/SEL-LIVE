"use client";

/**
 * Step 2 of the BOQ import: which column of the file fills which field. The sheet and the row its
 * headings are in were found when the file was opened, and can be put right here.
 */

import { AlertTriangle, ArrowRight, Loader2, RotateCcw } from "lucide-react";
import { BOQ_TYPE_NOTES, type BoqWorkbook } from "@/components/project-management/boq/boq-import-workbook";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { PmDataList, PmFormActions, PmSectionHead, type PmListColumn } from "@/components/project-management/pm-shell";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BOQ_HEADER_SEARCH,
  boqCellWords,
  repeatedBoqMatches,
  unmatchedBoqHeaders,
  type BoqColumnMap,
  type BoqImportField,
  type BoqSheetData,
} from "@/lib/project-management-boq-import";

const NOT_FILLED = "__not_filled__";
const WORD_LIST = new Intl.ListFormat("en-IN");
const count = (value: number) => value.toLocaleString("en-IN");

/** The first value the file holds under a heading, so the reader can tell what the column is. */
const firstValue = (data: BoqSheetData, header: string): string => {
  for (const row of data.rows) {
    const words = boqCellWords(row.cells[header]);
    if (words) return words;
  }
  return "";
};

export function BoqImportColumns({
  book,
  sheetIndex,
  headerRow,
  data,
  fields,
  map,
  checking,
  onSheet,
  onHeaderRow,
  onMap,
  onMatchAgain,
  onOtherFile,
  onCheck,
}: {
  book: BoqWorkbook;
  sheetIndex: number;
  headerRow: number;
  data: BoqSheetData;
  fields: readonly BoqImportField[];
  map: BoqColumnMap;
  checking: boolean;
  onSheet: (index: number) => void;
  onHeaderRow: (row: number) => void;
  onMap: (key: string, header: string) => void;
  onMatchAgain: () => void;
  onOtherFile: () => void;
  onCheck: () => void;
}) {
  const kept = unmatchedBoqHeaders(data.headers, map);
  const repeated = repeatedBoqMatches(map);
  const missing = fields.filter((field) => field.required && !map[field.key]);
  const filled = fields.filter((field) => map[field.key]).length;
  const takenBy = new Map(fields.filter((field) => map[field.key]).map((field) => [map[field.key], field.label]));
  const samples = new Map(data.headers.map((header) => [header, firstValue(data, header)]));

  const stop = !data.rows.length
    ? `No lines were found under row ${headerRow} of “${book.sheets[sheetIndex].name}”. Choose another sheet, or the row its headings are in.`
    : missing.length
      ? `Choose the column of the file for ${WORD_LIST.format(missing.map((field) => field.label))}.`
      : repeated.size
        ? `${WORD_LIST.format([...repeated].map((header) => `“${header}”`))} fills more than one field. Each column can fill one.`
        : "";

  const columns: PmListColumn<BoqImportField & { id: string }>[] = [
    {
      header: "BOQ field",
      mobile: "title",
      className: "min-w-44",
      cell: (field) => (
        <span className="inline-flex max-w-full items-center gap-1.5 font-medium">
          <span className="min-w-0">
            {field.label}
            {field.required ? (
              <span className="ml-0.5 text-destructive" title="Required">
                *<span className="sr-only"> required</span>
              </span>
            ) : null}
          </span>
          {field.hint ? <BoqTip label={`About ${field.label}`}>{field.hint}</BoqTip> : null}
        </span>
      ),
    },
    {
      header: "Holds",
      className: "whitespace-nowrap",
      cell: (field) => BOQ_TYPE_NOTES[field.type].label,
    },
    {
      header: "Column in your file",
      mobile: "footer",
      className: "min-w-64",
      cell: (field) => (
        <Select
          value={map[field.key] || NOT_FILLED}
          onValueChange={(value) => onMap(field.key, value === NOT_FILLED ? "" : value)}
          disabled={checking}
        >
          <SelectTrigger className="w-full min-w-0 text-left" aria-label={`Column in your file for ${field.label}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NOT_FILLED}>Leave blank</SelectItem>
            {data.headers.map((header) => {
              const other = takenBy.get(header);
              const taken = other !== undefined && map[field.key] !== header;
              return (
                <SelectItem key={header} value={header} disabled={taken}>
                  {taken ? `${header} (fills ${other})` : header}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      ),
    },
    {
      header: "First value",
      className: "max-w-56",
      cell: (field) => {
        const sample = samples.get(map[field.key]);
        return sample ? (
          <span className="block truncate" title={sample}>
            {sample}
          </span>
        ) : (
          <span className="text-muted-foreground">{map[field.key] ? "Empty column" : "–"}</span>
        );
      },
    },
    {
      header: "Match",
      mobile: "aside",
      cell: (field) => {
        const header = map[field.key];
        if (header && repeated.has(header)) return <StatusBadge tone="danger">Used twice</StatusBadge>;
        if (header) return <StatusBadge tone="success">Matched</StatusBadge>;
        return field.required ? (
          <StatusBadge tone="danger">Needed</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">Left blank</StatusBadge>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <DprStatStrip label="The file" columns={3}>
        <DprStat label="Lines in the sheet" value={count(data.rows.length)} detail={`below row ${headerRow}`} accent="#7c3aed" />
        <DprStat
          label="Fields matched"
          value={`${filled} of ${fields.length}`}
          detail={missing.length ? `${missing.length} needed still` : "every needed one"}
          accent={missing.length ? "#e11d48" : "#059669"}
          valueClassName={missing.length ? "text-rose-600" : undefined}
        />
        <DprStat label="Other columns" value={count(kept.length)} detail="kept under their own headings" accent="#64748b" />
      </DprStatStrip>

      <section className="space-y-4 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5" aria-label="Columns">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <div className="min-w-0 space-y-1.5">
            <p className="flex min-h-5 items-center text-sm font-medium">File</p>
            <p className="flex min-h-10 items-center break-all text-sm text-muted-foreground">{book.fileName}</p>
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex min-h-5 items-center">
              <Label htmlFor="boq-import-sheet">Sheet</Label>
            </div>
            <Select value={String(sheetIndex)} onValueChange={(value) => onSheet(Number(value))} disabled={checking}>
              <SelectTrigger id="boq-import-sheet" className="min-w-0 text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {book.sheets.map((sheet, index) => (
                  <SelectItem key={sheet.name} value={String(index)}>
                    {sheet.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <div className="flex min-h-5 items-center gap-1.5">
              <Label htmlFor="boq-import-heading-row">Headings are in</Label>
              <BoqTip label="About the heading row">
                The row that names the columns. Titles above it are passed over; every row below it is read as a line.
              </BoqTip>
            </div>
            <Select value={String(headerRow)} onValueChange={(value) => onHeaderRow(Number(value))} disabled={checking}>
              <SelectTrigger id="boq-import-heading-row" className="min-w-0 text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: BOQ_HEADER_SEARCH }, (_, index) => index + 1).map((row) => (
                  <SelectItem key={row} value={String(row)}>
                    Row {row}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" variant="outline" onClick={onMatchAgain} disabled={checking || !data.headers.length}>
            <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
            Match again
          </Button>
        </div>

        <PmDataList
          rows={fields.map((field) => ({ ...field, id: field.key }))}
          columns={columns}
          // White on white otherwise: a phone's cards lie on this card, not on the page.
          rowClassName={() => "max-sm:border-border"}
        />

        {kept.length ? (
          <div className="space-y-2">
            <PmSectionHead
              title="Other columns of the file"
              info="They fill none of the fields above, so they are kept with each line under their own headings. They can be shown in the BOQ from Settings › BOQ columns."
            />
            <ul className="flex flex-wrap gap-1.5">
              {kept.map((header) => (
                <li key={header} className="min-w-0 max-w-full">
                  <Badge variant="neutral" className="max-w-full">
                    <span className="truncate" title={header}>
                      {header}
                    </span>
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {data.headless.length ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              {data.headless.length === 1 ? "Column" : "Columns"} {WORD_LIST.format(data.headless)} of the sheet{" "}
              {data.headless.length === 1 ? "has" : "have"} values but no heading, and will not be imported. Give{" "}
              {data.headless.length === 1 ? "it a heading" : "them headings"} in Excel to bring them in.
            </span>
          </p>
        ) : null}

        {stop ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{stop}</span>
          </p>
        ) : null}

        <PmFormActions>
          <Button type="button" variant="outline" onClick={onOtherFile} disabled={checking}>
            Choose another file
          </Button>
          <Button type="button" onClick={onCheck} disabled={checking || Boolean(stop)}>
            {checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {checking ? "Checking the lines…" : "Check the lines"}
            {checking ? null : <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />}
          </Button>
        </PmFormActions>
      </section>
    </div>
  );
}
