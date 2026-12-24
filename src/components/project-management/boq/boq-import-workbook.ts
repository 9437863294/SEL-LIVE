/**
 * The Excel side of the BOQ import: opening the person's workbook, and the two templates.
 * exceljs is loaded when it is first needed, so the page itself opens without it.
 */

import type { Worksheet } from "exceljs";
import type { BoqColumnConfig } from "@/lib/project-management-boq-columns";
import {
  boqImportFields,
  boqTemplateHeaders,
  findBoqHeaderRow,
  readBoqSheet,
  type BoqImportField,
  type BoqSheetLike,
} from "@/lib/project-management-boq-import";

export interface BoqWorkbookSheet {
  name: string;
  sheet: BoqSheetLike;
  /** The row its headings were found in. */
  headerRow: number;
}

export interface BoqWorkbook {
  fileName: string;
  sheets: BoqWorkbookSheet[];
  /** The sheet that reads most like a BOQ. */
  best: number;
}

/** Why a file cannot be opened, in words for the person. */
export class BoqWorkbookError extends Error {}

const loadExcel = async () => (await import("exceljs")).default;

const NO_ROW: ReturnType<BoqSheetLike["getRow"]> = { values: [], getCell: () => ({}) };

const sheetOf = (worksheet: Worksheet): BoqSheetLike => ({
  rowCount: worksheet.rowCount,
  // `getRow` would make every row that is not there, and a sheet can be formatted to its last one.
  getRow: (row) => worksheet.findRow(row) ?? NO_ROW,
});

export async function openBoqWorkbook(file: File, fields: readonly BoqImportField[]): Promise<BoqWorkbook> {
  const name = file.name.toLowerCase();
  if (!name.endsWith(".xlsx")) {
    throw new BoqWorkbookError(
      /\.(xls|xlsm|xlsb|csv|ods)$/.test(name)
        ? `“${file.name}” is not an .xlsx workbook. Open it in Excel, choose Save As › Excel Workbook (*.xlsx), and choose the new file.`
        : `“${file.name}” is not an Excel workbook. Choose an .xlsx file.`,
    );
  }

  const ExcelJS = await loadExcel();
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch (error) {
    console.error("Failed to open the BOQ workbook:", error);
    throw new BoqWorkbookError(
      `“${file.name}” could not be opened. If it asks for a password in Excel, save a copy without one; otherwise open it in Excel and save it again.`,
    );
  }

  let best = 0;
  let mostFound = -1;
  const sheets = workbook.worksheets.map((worksheet, index) => {
    const sheet = sheetOf(worksheet);
    const { row, found } = findBoqHeaderRow(sheet, fields);
    // A sheet of headings alone names every field and holds no line.
    const score = readBoqSheet(sheet, row).rows.length ? found : -1;
    if (score > mostFound) {
      best = index;
      mostFound = score;
    }
    return { name: worksheet.name, sheet, headerRow: row };
  });
  if (mostFound < 0) {
    throw new BoqWorkbookError(
      `“${file.name}” holds no BOQ lines. A sheet needs a row of headings with the lines below it.`,
    );
  }
  return { fileName: file.name, sheets, best };
}

/* ── Templates ──────────────────────────────────────────────────────────────────────────────── */

const SAMPLE_ROWS: ReadonlyArray<Readonly<Record<string, string | number>>> = [
  {
    "Project Name": "Sample Project",
    "Sub-Division": "Electrical",
    Site: "Site A",
    "Scope 1": "Substation",
    "Scope 2": "Supply",
    "Category 1": "Electrical Works",
    "Category 2": "Panels",
    "Category 3": "Indoor",
    "ERP SL NO": "ERP-001",
    "BOQ SL No": "1.1",
    Description: "Supply of HT panel complete with accessories",
    Unit: "Nos",
    QTY: 2,
    "Unit Rate": 125000,
    "Total Amount": 250000,
    "Budget Price": 115000,
    "F&I %": 5,
    "F&I Price": 5750,
    "Total Budget Price": 230000,
    "Start Date": "2026-08-10",
    "End Date": "2026-08-25",
    MDL: "Yes",
  },
  {
    "Project Name": "Sample Project",
    "Sub-Division": "Civil",
    Site: "Site A",
    "Scope 1": "Substation",
    "Scope 2": "Civil",
    "Category 1": "Civil Works",
    "Category 2": "Foundation",
    "Category 3": "Outdoor",
    "ERP SL NO": "ERP-002",
    "BOQ SL No": "2.1",
    Description: "Equipment foundation including reinforcement",
    Unit: "Cum",
    QTY: 12.5,
    "Unit Rate": 8500,
    "Total Amount": 106250,
    "Budget Price": 8000,
    "F&I %": 3,
    "F&I Price": 240,
    "Total Budget Price": 100000,
    "Start Date": "2026-08-15",
    "End Date": "2026-09-05",
    MDL: "No",
  },
];

/** What a cell of each kind may hold, as the instructions say it. */
export const BOQ_TYPE_NOTES: Readonly<Record<BoqImportField["type"], { label: string; note: string }>> = {
  text: { label: "Text", note: "" },
  number: { label: "Number", note: "A number, not below zero." },
  percentage: { label: "Percentage", note: "From 0 to 100." },
  date: { label: "Date", note: "A date like 2026-03-31 or 31/03/2026." },
  yesno: { label: "Yes or No", note: "Yes or No." },
};

const instructionRows = (fields: readonly BoqImportField[], withSamples: boolean): string[][] => [
  ...(withSamples ? [["Sample rows", "", "", "Delete the two sample rows before you import your own lines."]] : []),
  ...fields.map((field) => [
    field.key === field.label ? field.label : `${field.label} (${field.key})`,
    BOQ_TYPE_NOTES[field.type].label,
    field.required ? "Required" : "Optional",
    field.hint ?? BOQ_TYPE_NOTES[field.type].note,
  ]),
  ["F&I Price", "Number", "Calculated", "Worked out during the import: Budget Price × F&I % ÷ 100."],
  ["Total Budget Price", "Number", "Calculated", "Worked out during the import: Budget Price × QTY."],
  ["Other columns", "Any", "Optional", "A column that fills none of these fields is kept under its own heading."],
];

function styleHeadings(sheet: Worksheet, colour: string) {
  sheet.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: colour } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

export async function downloadBoqTemplate(columns: readonly BoqColumnConfig[], withSamples: boolean): Promise<void> {
  const ExcelJS = await loadExcel();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SEL Project Management";

  const headings = boqTemplateHeaders(columns);
  const lines = workbook.addWorksheet("BOQ Import");
  lines.columns = headings.map((heading) => ({
    header: heading,
    width: withSamples && heading === "Description" ? 52 : Math.min(42, Math.max(14, heading.length + 4)),
  }));
  if (withSamples) {
    for (const sample of SAMPLE_ROWS) {
      lines.addRow(headings.map((heading) => sample[heading] ?? "")).alignment = { vertical: "top", wrapText: true };
    }
  }
  lines.getRow(1).height = 24;
  lines.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headings.length } };
  styleHeadings(lines, "FF2563EB");

  const instructions = workbook.addWorksheet("Instructions");
  instructions.columns = [
    { header: "Field", width: 24 },
    { header: "Data Type", width: 18 },
    { header: "Requirement", width: 18 },
    { header: "Validation / Notes", width: 90 },
  ];
  instructions.addRows(instructionRows(boqImportFields(columns), withSamples));
  styleHeadings(instructions, "FF0F766E");

  const url = URL.createObjectURL(
    new Blob([await workbook.xlsx.writeBuffer()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = withSamples ? "boq-import-sample.xlsx" : "boq-import-template.xlsx";
  anchor.click();
  URL.revokeObjectURL(url);
}
