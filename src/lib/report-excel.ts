/**
 * Shared "download this report as a real Excel workbook" helper for the Recurring Payments
 * reports section. Every report used to hand-roll a CSV export (`downloadCsv` in
 * recurring-payments.ts) except the module's overview dashboard, which alone built a styled
 * multi-sheet .xlsx via `exceljs` — so every report's "Export" button produced a different format
 * for no real reason. This generalizes that dashboard's approach so any report can produce the
 * same properly-typed, frozen-header, auto-filtered workbook, with one or more sheets.
 */
export interface ExcelColumn {
  header: string;
  key: string;
  width?: number;
  /**
   * An Excel number format for the column's cells — `'dd-mmm-yyyy hh:mm'` for a timestamp,
   * `'#,##0.00'` for money. Optional, and absent from every existing caller, so their workbooks are
   * unchanged; a register that exports real dates and amounts needs it, or Excel shows a date as a
   * serial number and an amount without its decimals.
   */
  numFmt?: string;
}

export interface ExcelSheet {
  name: string;
  columns: ExcelColumn[];
  rows: Array<Record<string, unknown>>;
  /**
   * The number format of one cell, by the index of its row, for a column that holds amounts, dates
   * and percentages together. Where it returns nothing the column's own `numFmt` stands.
   */
  cellFormat?: (rowIndex: number, key: string) => string | undefined;
}

function styleSheet(sheet: {
  getRow: (row: number) => { font: unknown; fill: unknown };
  views: unknown[];
  autoFilter?: unknown;
  rowCount: number;
  columnCount: number;
}) {
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F9D74' } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: sheet.columnCount } };
}

function downloadBlob(blob: Blob, filename: string) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

/**
 * Single-sheet export for reports whose rows are already shaped as `{ 'Column header': value }`.
 *
 * Columns are derived from the first row's keys, so a caller that builds its rows in the order it
 * wants them read doesn't also have to maintain a parallel column spec that can drift out of step
 * with it. Width is estimated from the header, which is close enough for a register and avoids
 * every caller guessing pixel counts. Use `exportWorkbook` directly when a report needs several
 * sheets or specific widths.
 */
export async function exportRowsToExcel(
  title: string,
  rows: Array<Record<string, unknown>>,
  options: { filename?: string; sheetName?: string } = {},
) {
  const headers = Object.keys(rows[0] || {});
  await exportWorkbook(options.filename || `${title}.xlsx`, [
    {
      // Excel rejects sheet names over 31 characters or containing []:*?/\ — trim rather than throw
      // on a report whose title is a sentence.
      name: (options.sheetName || title).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1',
      columns: headers.map(header => ({ header, key: header, width: Math.min(40, Math.max(12, header.length + 4)) })),
      rows,
    },
  ]);
}

/** Builds a workbook from one or more sheets and triggers a browser download of the .xlsx file. */
export async function exportWorkbook(filename: string, sheets: ExcelSheet[]) {
  const buffer = await buildWorkbookBuffer(sheets);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, filename);
}

/**
 * The .xlsx bytes for one or more sheets, without downloading them — split out of `exportWorkbook`
 * so the file itself can be opened and checked under `node --test`, where there is no `document`.
 */
export async function buildWorkbookBuffer(sheets: ExcelSheet[]) {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SEL Live';
  workbook.created = new Date();
  sheets.forEach(({ name, columns, rows, cellFormat }) => {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = columns.map(({ numFmt, ...column }) => (numFmt ? { ...column, style: { numFmt } } : column));
    rows.forEach((row, index) => {
      const added = sheet.addRow(row);
      if (!cellFormat) return;
      for (const { key } of columns) {
        const numFmt = cellFormat(index, key);
        if (numFmt) added.getCell(key).numFmt = numFmt;
      }
    });
    if (rows.length) styleSheet(sheet as Parameters<typeof styleSheet>[0]);
  });
  return workbook.xlsx.writeBuffer();
}
