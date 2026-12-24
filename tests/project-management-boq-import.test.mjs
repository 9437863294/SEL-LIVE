import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  boqCellWords,
  boqImportCounts,
  boqImportDate,
  boqImportFields,
  boqImportFindings,
  boqImportKey,
  boqLeftOutSheet,
  boqTemplateHeaders,
  checkBoqRows,
  findBoqHeaderRow,
  formatRowNumbers,
  matchBoqColumns,
  readBoqSheet,
  repeatedBoqMatches,
  stillNewBoqRows,
  unmatchedBoqHeaders,
} from "../src/lib/project-management-boq-import.ts";
import { mergeBoqColumns } from "../src/lib/project-management-boq-columns.ts";
import { buildWorkbookBuffer } from "../src/lib/report-excel.ts";

const COLUMNS = mergeBoqColumns(undefined);
const FIELDS = boqImportFields(COLUMNS);

/** A sheet as exceljs reads it back from a saved file, which is not what was put in. */
async function savedSheet(rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("BOQ");
  for (const row of rows) sheet.addRow(row);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  return loaded.worksheets[0];
}

const HEADINGS = ["Scope 1", "Scope 2", "ERP SL NO", "BOQ SL No", "Description", "Unit", "QTY", "Unit Rate"];

async function check(headings, rows, { existing = [], projectName = "Line 1" } = {}) {
  const { headers, rows: read } = readBoqSheet(await savedSheet([headings, ...rows]));
  return checkBoqRows({
    rows: read,
    headers,
    columns: COLUMNS,
    map: matchBoqColumns(headers, FIELDS),
    projectName,
    existing: new Map(existing.map((line) => [boqImportKey(line), line])),
  });
}

test("live and calculated columns are not asked for, but the template keeps the calculated ones", () => {
  const keys = FIELDS.map((field) => field.key);
  for (const key of ["Indent Qty", "PO Qty", "GRN Accepted Qty", "Qty Reconciliation", "F&I Price", "Total Budget Price"]) {
    assert.ok(!keys.includes(key), key);
  }
  assert.deepEqual(
    FIELDS.filter((field) => field.required).map((field) => field.key),
    ["BOQ SL No", "Description", "QTY"],
  );
  const template = boqTemplateHeaders(COLUMNS);
  assert.ok(template.includes("F&I Price"));
  assert.ok(!template.includes("GRN Accepted Qty"));
});

test("a renamed column is matched by its own name and by the company's", () => {
  const renamed = boqImportFields(COLUMNS.map((column) => (column.key === "Unit" ? { ...column, label: "Measure" } : column)));
  assert.equal(matchBoqColumns(["Measure"], renamed).Unit, "Measure");
  assert.equal(matchBoqColumns(["uom"], renamed).Unit, "uom");
  assert.equal(matchBoqColumns(["UNIT"], renamed).Unit, "UNIT");
});

test("one heading fills one field, and the rest are kept under their own names", () => {
  const headers = ["SL. No.", "Item Description", "Quantity", "Drawing Ref", "F&I price", "Why it was left out"];
  const map = matchBoqColumns(headers, FIELDS);
  assert.equal(map["BOQ SL No"], "SL. No.");
  assert.equal(map.Description, "Item Description");
  assert.equal(map.QTY, "Quantity");
  assert.deepEqual(unmatchedBoqHeaders(headers, map), ["Drawing Ref"]);
  assert.deepEqual([...repeatedBoqMatches({ QTY: "Quantity", Unit: "Quantity", MDL: "" })], ["Quantity"]);
});

test("a heading goes to the field it names before one that only contains it", () => {
  const map = matchBoqColumns(["Sl No", "Item Description (IS)", "Rate (₹)", "Unit Rate in INR", "No", "%"], FIELDS);
  assert.equal(map["BOQ SL No"], "Sl No");
  assert.equal(map["ERP SL NO"], undefined);
  assert.equal(map.Description, "Item Description (IS)");
  assert.equal(map["Unit Rate"], "Rate (₹)");
  assert.deepEqual(Object.values(map).filter((header) => header === "No" || header === "%"), []);
});

test("cells are read as the person sees them, whatever Excel wraps them in", async () => {
  const sheet = await savedSheet([
    ["Total", "Zero", "Unsaved", "Broken", "Link", "Rich", "Date", "Flag"],
    [
      { formula: "2*3", result: 6 },
      { formula: "1-1", result: 0 },
      { formula: "A1" },
      { formula: "1/0", result: { error: "#DIV/0!" } },
      { text: "Drawing 5", hyperlink: "https://example.com/5" },
      { richText: [{ text: "Sus" }, { text: "pension" }] },
      new Date(Date.UTC(2026, 2, 31)),
      true,
    ],
  ]);
  const [row] = readBoqSheet(sheet).rows;
  assert.equal(row.cells.Total, 6);
  assert.equal(row.cells.Zero, 0);
  assert.equal(row.cells.Unsaved.fault, "uncalculated");
  assert.equal(row.cells.Broken.fault, "error");
  assert.equal(boqCellWords(row.cells.Broken), "#DIV/0!");
  assert.equal(row.cells.Link, "Drawing 5");
  assert.equal(row.cells.Rich, "Suspension");
  assert.equal(boqCellWords(row.cells.Date), "2026-03-31");
  assert.equal(row.cells.Flag, true);
});

test("rows keep their Excel numbers, and columns without a heading are named", async () => {
  const sheet = await savedSheet([["Unit", "Unit", null, "QTY"], ["Nos", "Kg", null, 1], [], ["Mtr", "", "stray", 2]]);
  const read = readBoqSheet(sheet);
  assert.deepEqual(read.headers, ["Unit", "Unit (2)", "QTY"]);
  assert.deepEqual(read.rows.map((row) => row.rowNumber), [2, 4]);
  assert.deepEqual(read.headless, ["C"]);
});

test("the heading row is found under a title", async () => {
  const titled = await savedSheet([["Bill of Quantities"], ["Project: Line 1"], HEADINGS, ["", "Supply", "1", "1", "Tower", "Nos", 2, 5]]);
  assert.equal(findBoqHeaderRow(titled, FIELDS).row, 3);
  assert.equal(readBoqSheet(titled, 3).rows[0].cells.Description, "Tower");
  const plain = await savedSheet([HEADINGS, ["", "Supply", "1", "1", "Unit", "Nos", 2, 5]]);
  assert.equal(findBoqHeaderRow(plain, FIELDS).row, 1);
  assert.deepEqual(findBoqHeaderRow(await savedSheet([["Notes"], ["Unit"]]), FIELDS), { row: 1, found: 1 });
});

test("a good row is stored with its figures worked out", async () => {
  const [row] = await check(
    [...HEADINGS, "Budget Price", "F&I %", "Start Date", "End Date", "MDL", "Drawing Ref", "F&I Price"],
    [["Main", "Supply", "E-1", "1.1", "Tower", "Nos", "1,200.5", 10, 8.005, 5, "01/04/2026", new Date(Date.UTC(2026, 3, 30)), "y", "D-7", 999]],
  );
  assert.equal(row.verdict, "new");
  assert.deepEqual(row.problems, []);
  assert.equal(row.data.QTY, 1200.5);
  assert.equal(row.data["Total Amount"], 12005);
  assert.equal(row.data["F&I Price"], 0.4);
  assert.equal(row.data["Total Budget Price"], Math.round(row.data["Budget Price"] * 1200.5 * 100) / 100);
  assert.equal(row.data["Start Date"], "2026-04-01");
  assert.equal(row.data["End Date"], "2026-04-30");
  assert.equal(row.data.MDL, "Yes");
  assert.equal(row.data["Drawing Ref"], "D-7");
  assert.equal(row.data["Project Name"], "Line 1");
  // Counted from the project's registers; stored blank, as every import has.
  assert.equal(row.data["GRN Accepted Qty"], 0);
  assert.equal(row.data["MC Status"], "");
});

test("a section heading needs no quantity, unit or lane", async () => {
  const [row] = await check(HEADINGS, [["Main", "", "", "14", "BUS BAR & CIRCUIT MATERIALS", "", "", ""]]);
  assert.equal(row.verdict, "new");
  assert.equal(row.data.QTY, 0);
  assert.deepEqual(row.warnings.map((warning) => warning.kind), ["noSerial"]);
});

test("every reason a row is refused is given in words", async () => {
  const [row] = await check(
    [...HEADINGS, "F&I %", "Start Date", "End Date", "MDL"],
    [["Main", "Supply", "E-1", "", "", "Nos", "two", -5, 140, "2026-02-30", "2026-05-01", "maybe"]],
  );
  assert.equal(row.verdict, "problem");
  assert.deepEqual(row.problems, [
    "BOQ SL No is missing.",
    "Description is missing.",
    "QTY “two” is not a number.",
    "Unit Rate cannot be below zero.",
    "F&I % cannot be more than 100.",
    "Start Date “2026-02-30” is not a date. Write it like 2026-03-31 or 31/03/2026.",
    "MDL “maybe” must be Yes or No.",
  ]);
});

test("dates come in pairs and in order", async () => {
  const headings = [...HEADINGS, "Start Date", "End Date"];
  const line = ["Main", "Supply", "E-1", "1", "Tower", "Nos", 1, 1];
  const problems = async (start, end) => (await check(headings, [[...line, start, end]]))[0].problems;
  assert.deepEqual(await problems("2026-04-01", ""), ["Start Date and End Date must both be filled, or both left blank."]);
  assert.deepEqual(await problems("2026-04-02", "2026-04-01"), ["End Date is before Start Date."]);
  assert.deepEqual(await problems("2026-04-01", "2026-04-01"), []);
  assert.equal(boqImportDate(46113), "2026-04-01");
  assert.equal(boqImportDate("1-4-2026"), "2026-04-01");
  assert.equal(boqImportDate("April"), "");
});

test("a line is known by scope 1, scope 2 and its ERP number, whatever the case", async () => {
  const rows = await check(
    HEADINGS,
    [
      ["Main", "Supply", "E-1", "1", "Tower", "Nos", 1, 1],
      [" main ", "SUPPLY", "e-1", "2", "Again", "Nos", 1, 1],
      ["Main", "Civil", "E-1", "3", "Another lane", "Nos", 1, 1],
      ["Main", "Supply", "E-9", "4", "Held already", "Nos", "x", 1],
      ["Main", "Supply", "E-9", "5", "Held and repeated", "Nos", 1, 1],
    ],
    {
      existing: [
        { "Scope 1": "MAIN", "Scope 2": "Supply", "ERP SL NO": "E-9", "BOQ SL No": "4", Description: "Held  already", Unit: "nos", QTY: 1, "Unit Rate": 1 },
      ],
    },
  );
  assert.deepEqual(rows.map((row) => row.verdict), ["new", "repeated", "new", "existing", "changed"]);
  assert.equal(rows[1].problems[0], "Same Scope 1, Scope 2 and ERP SL NO as row 2.");
  assert.deepEqual(rows[3].problems, [
    "Already in the BOQ, with the same Scope 1, Scope 2 and ERP SL NO.",
    "QTY “x” is not a number.",
  ]);
  assert.deepEqual(boqImportCounts(rows), { new: 2, changed: 1, existing: 1, repeated: 1, problem: 0 });
});

test("a line the BOQ holds with other values says which, and a blank cell says nothing", async () => {
  const held = {
    "Scope 1": "Main", "Scope 2": "Supply", "ERP SL NO": "E-1", "BOQ SL No": 1, Description: "Tower", Unit: "Nos",
    QTY: "1,000", "Unit Rate": 12.5, "Budget Price": 10, "Start Date": "2026-04-01", "End Date": "2026-04-30", MDL: "yes",
  };
  const headings = [...HEADINGS, "Budget Price", "Start Date", "End Date", "MDL"];
  const reasons = async (row) => {
    const [line] = await check(headings, [row], { existing: [held] });
    return [line.verdict, line.problems.slice(1)];
  };
  const dates = ["01/04/2026", new Date(Date.UTC(2026, 3, 30))];
  assert.deepEqual(await reasons(["main", "supply", "e-1", "1", "TOWER", "Nos", 1000, 12.5, "", ...dates, "Y"]), ["existing", []]);
  assert.deepEqual(await reasons(["Main", "Supply", "E-1", "1", "Tower", "", 1200, 12.5, 11, "02/04/2026", dates[1], "No"]), [
    "changed",
    [
      "QTY: 1,000 in the BOQ, 1,200 in the file; Budget Price: 10 in the BOQ, 11 in the file; " +
        "Start Date: 2026-04-01 in the BOQ, 2026-04-02 in the file; MDL: Yes in the BOQ, No in the file.",
    ],
  ]);
  const longer = "Supply of double circuit suspension tower with all fittings and fasteners";
  assert.deepEqual((await reasons(["Main", "Supply", "E-1", "1", longer, "", "", "", "", ...dates, ""]))[1], [
    "Description: worded differently.",
  ]);
});

test("a line already held is recognised under its older serial name; none has no identity", () => {
  assert.equal(boqImportKey({ "Scope 1": "A", "Scope 2": "Supply", "ERP Serial No": 12 }), "a__supply__12");
  assert.equal(boqImportKey({ "Scope 1": "A", "ERP SL NO": "  " }), "");
});

test("what is stored differently from what was meant is said, not refused", async () => {
  const [row] = await check(
    [...HEADINGS, "Budget Price", "F&I %"],
    [["Main", "HT Panel", "E-1", "1", "Panel", "Nos", { formula: "A9" }, 1, "tbd", 0.05]],
  );
  assert.equal(row.verdict, "new");
  assert.equal(row.data["Budget Price"], 0);
  assert.equal(row.data["F&I %"], 0.05);
  assert.deepEqual(row.warnings.map((warning) => warning.kind), ["uncalculated", "budget", "percent"]);
  const [lane] = await check(HEADINGS, [["Main", "HT Panel", "E-1", "1", "Panel", "Nos", 2, 1]]);
  assert.deepEqual(lane.warnings, [
    { kind: "noLane", text: "Scope 2 is “HT Panel”, not Supply, Civil or Erection." },
  ]);
});

test("an Excel error in a field stops the row; in a column kept as it is, it does not", async () => {
  const broken = { formula: "1/0", result: { error: "#DIV/0!" } };
  const rows = await check(
    [...HEADINGS, "Drawing Ref"],
    [
      ["Main", "Supply", "E-1", "1", "Tower", "Nos", broken, 1, ""],
      ["Main", "Supply", "E-2", "2", "Tower", "Nos", 1, 1, broken],
    ],
  );
  assert.deepEqual(rows[0].problems, ["QTY holds the Excel error #DIV/0!."]);
  assert.equal(rows[1].verdict, "new");
  assert.equal(rows[1].data["Drawing Ref"], "#DIV/0!");
});

test("nothing is written twice when the BOQ has moved on since the check", async () => {
  const rows = await check(HEADINGS, [
    ["Main", "Supply", "E-1", "1", "Tower", "Nos", 1, 1],
    ["Main", "Supply", "E-2", "2", "Bolt", "Nos", 1, 1],
    ["Main", "Supply", "", "3", "No number", "Nos", 1, 1],
  ]);
  const { rows: left, added } = stillNewBoqRows(rows, new Set(["main__supply__e-1"]));
  assert.deepEqual(left.map((row) => row.rowNumber), [3, 4]);
  assert.equal(added, 1);
});

test("findings name their rows, for the rows that will be written", async () => {
  const rows = await check(HEADINGS, [
    ["Main", "Supply", "", "1", "Tower", "Nos", 1, 1],
    ["Main", "Supply", "", "2", "Bolt", "Nos", 1, 1],
    ["Main", "Supply", "", "3", "Refused", "Nos", "x", 1],
  ]);
  const findings = boqImportFindings(rows);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "noSerial");
  assert.deepEqual(findings[0].rows, [2, 3]);
  assert.equal(formatRowNumbers([9, 2, 3, 4, 12]), "2–4, 9, 12");
  assert.equal(formatRowNumbers([1, 3, 5, 7, 8], 2), "1, 3 and 3 more");
  assert.equal(formatRowNumbers([]), "");
});

test("the file of rows to correct can be chosen again as it is", async () => {
  const rows = await check(
    [...HEADINGS, "Start Date", "End Date"],
    [
      ["Main", "Supply", "E-1", "1", "Good", "Nos", 1, 1, "", ""],
      ["Main", "Supply", "E-2", "2", "Bad", "Nos", "x", 0, new Date(Date.UTC(2026, 3, 1)), new Date(Date.UTC(2026, 3, 2))],
    ],
  );
  const headers = [...HEADINGS, "Start Date", "End Date"];
  const { columns, rows: left } = boqLeftOutSheet(rows, headers);
  assert.equal(left.length, 1);
  assert.equal(left[0]["Row in the first file"], 3);
  assert.equal(left[0]["Why it was left out"], "QTY “x” is not a number.");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildWorkbookBuffer([{ name: "Rows to correct", columns, rows: left }]));
  const again = readBoqSheet(workbook.worksheets[0]);
  const map = matchBoqColumns(again.headers, FIELDS);
  assert.deepEqual(unmatchedBoqHeaders(again.headers, map), []);
  const [row] = checkBoqRows({
    rows: again.rows,
    headers: again.headers,
    columns: COLUMNS,
    map,
    projectName: "Line 1",
    existing: new Map(),
  });
  assert.equal(row.data["Start Date"], "2026-04-01");
  assert.equal(row.data["Unit Rate"], 0);
  assert.deepEqual(row.problems, ["QTY “x” is not a number."]);
});
