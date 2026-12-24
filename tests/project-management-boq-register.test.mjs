import test from "node:test";
import assert from "node:assert/strict";

import {
  EMPTY_BOQ_SOURCES,
  NO_BOQ_FILTERS,
  aggregateBoqSources,
  boqAmountMismatch,
  boqBudgetValues,
  boqCell,
  boqCellExport,
  boqCellText,
  boqChangedFields,
  boqColumnTotal,
  boqColumnsFoldedAtFirst,
  boqEditConflicts,
  boqEditDraft,
  boqEditPatch,
  boqFilterOptions,
  boqIsoDate,
  boqLineAmount,
  boqLinesInUse,
  boqRebaseDraft,
  boqRegisterRow,
  boqScopeKey,
  boqSerialClash,
  boqSerialColumn,
  boqSourcesForColumns,
  boqTotals,
  compareBoqSlNo,
  filterBoqRows,
  isBoqLaneInScope1,
  readBoqItem,
  reconcileBoqLine,
  sortBoqRows,
  unreadBoqSources,
  validateBoqDraft,
  withBoqFilter,
} from "../src/lib/project-management-boq-register.ts";
import { DEFAULT_BOQ_COLUMNS } from "../src/lib/project-management-boq-columns.ts";

const line = (id, extra = {}) => ({
  id,
  "Scope 1": "Substation",
  "Scope 2": "Supply",
  "ERP SL NO": id,
  "BOQ SL No": id,
  Description: `Item ${id}`,
  Unit: "Nos",
  QTY: 100,
  "Unit Rate": 10,
  ...extra,
});

const rowsOf = (items, sources = {}) => {
  const totals = aggregateBoqSources({ ...EMPTY_BOQ_SOURCES, ...sources });
  return items.map((item) => boqRegisterRow(item, totals));
};

const column = (key, dataType = "text") => ({ key, dataType });
const nothing = new Set();
const say = (row, key, dataType, unread = nothing) => boqCellText(boqCell(row, column(key, dataType), unread));

const opensWith = (view, columns) => {
  const folded = boqColumnsFoldedAtFirst(view, columns);
  return columns.map(({ key }) => key).filter((key) => !folded.has(key));
};

test("a page opens with the columns it is for, and the rest one click away", () => {
  const costing = DEFAULT_BOQ_COLUMNS.filter((entry) => entry.showInCosting);
  assert.deepEqual(opensWith("costing", costing), [
    "BOQ SL No",
    "Description",
    "Unit",
    "QTY",
    "Unit Rate",
    "Total Amount",
    "Budget Price",
    "Total Budget Price",
  ]);
  const operational = DEFAULT_BOQ_COLUMNS.filter((entry) => entry.showInOperational);
  assert.deepEqual(opensWith("operational", operational), [
    "BOQ SL No",
    "Description",
    "Unit",
    "QTY",
    "JMC/MVAC Executed Qty",
    "JMC/MVAC Certified Qty",
    "Indent Qty",
    "PO Qty",
    "MDL Status",
  ]);
});

test("columns the company chose itself are never folded away", () => {
  const costing = DEFAULT_BOQ_COLUMNS.filter((entry) => entry.showInCosting);
  // Its own column, and one the standard leaves off in this view.
  const chosen = [...costing, { key: "Make" }, { key: "Site" }];
  assert.ok(opensWith("costing", chosen).includes("Make"));
  assert.ok(opensWith("costing", chosen).includes("Site"));
  // A short list was picked by hand: all of it shows.
  const short = ["Description", "Start Date", "End Date", "MDL Status"].map((key) => ({ key }));
  assert.deepEqual(opensWith("costing", short), short.map(({ key }) => key));
});

test("the serial that numbers the lines stays, whichever of the two it is", () => {
  const costing = DEFAULT_BOQ_COLUMNS.filter((entry) => entry.showInCosting);
  assert.equal(boqSerialColumn(costing), "BOQ SL No");
  const erpOnly = costing.filter(({ key }) => key !== "BOQ SL No");
  assert.equal(boqSerialColumn(erpOnly), "ERP SL NO");
  assert.equal(opensWith("costing", erpOnly)[0], "ERP SL NO");
  assert.equal(boqSerialColumn([{ key: "Description" }]), undefined);
});

test("a line's amount is the stored total, else quantity times rate, else nothing", () => {
  assert.equal(boqLineAmount({ "Total Amount": "1,250.50", QTY: 1, "Unit Rate": 1 }), 1250.5);
  assert.equal(boqLineAmount({ "Total Amount": 0, QTY: 5, "Unit Rate": 2 }), 0);
  assert.equal(boqLineAmount({ "Total Amount": "", QTY: "1,200", "Unit Rate": "2.5" }), 3000);
  assert.equal(boqLineAmount({ QTY: 5 }), null);
});

test("budget values keep the Costing page's rounding", () => {
  assert.deepEqual(boqBudgetValues({ "Budget Price": 115.555, "F&I %": 5, QTY: 3 }), {
    budgetPrice: 115.555,
    fiPercentage: 5,
    fiPrice: 5.78,
    totalBudgetPrice: 346.67,
  });
  assert.equal(boqBudgetValues({}).totalBudgetPrice, 0);
});

test("only indents that reserve and orders that are issued count", () => {
  const [row] = rowsOf([line("1")], {
    indents: [
      { status: "Approved", workflowEnrolled: true, items: [{ boqItemId: "1", requestedQty: "20" }] },
      { status: "Draft", workflowEnrolled: true, items: [{ boqItemId: "1", requestedQty: 500 }] },
      { status: "Submitted", items: [{ boqItemId: "1", requestedQty: 5 }] },
      { status: "Rejected", items: [{ boqItemId: "1", requestedQty: 500 }] },
    ],
    purchaseOrders: [
      { status: "Issued", items: [{ boqItemId: "1", qty: 15 }] },
      { status: "Received", items: [{ boqItemId: "1", qty: "1,000" }] },
      { status: "Draft", items: [{ boqItemId: "1", qty: 500 }] },
    ],
  });
  assert.equal(row.figures.indentQty, 25);
  assert.equal(row.figures.poQty, 1015);
});

test("measurements join on both scopes and the client's serial, rejected ones left out", () => {
  const [row, other] = rowsOf([line("1"), line("2", { "BOQ SL No": "1", "Scope 2": "Civil" })], {
    jmcEntries: [
      { status: "Completed", items: [{ boqSlNo: "1", scope1: "SUBSTATION", scope2: "supply", executedQty: 6, certifiedQty: "4" }] },
      { status: "Rejected", items: [{ boqSlNo: "1", scope1: "Substation", scope2: "Supply", executedQty: 90, certifiedQty: 90 }] },
    ],
  });
  assert.equal(row.figures.executed, 6);
  assert.equal(row.figures.certified, 4);
  assert.equal(row.figures.jmcAmount, 40);
  assert.equal(other.figures.executed, 0);
});

test("a line without a serial is not given the measurements that name none", () => {
  const nameless = { status: "Completed", items: [{ scope1: "Substation", scope2: "Civil", executedQty: 900, certifiedQty: 900 }] };
  const [row] = rowsOf([line("1", { "BOQ SL No": "", "Scope 2": "Civil" })], { jmcEntries: [nameless] });
  assert.equal(row.figures.executed, 0);
  assert.equal(row.figures.ledger.worstSeverity, null);
});

test("the supply gates say nothing until the line is on an order", () => {
  const gates = { inspections: [{ boqItemId: "1", qtyAccepted: 7 }], mdccs: [{ boqItemId: "1", status: "Issued" }] };
  const [before] = rowsOf([line("1")], gates);
  assert.equal(say(before, "Inspection Accepted Qty", "number"), "—");
  assert.equal(say(before, "MC Status"), "—");
  const [after] = rowsOf([line("1")], { ...gates, purchaseOrders: [{ status: "Issued", items: [{ boqItemId: "1", qty: 10 }] }] });
  assert.equal(say(after, "Inspection Accepted Qty", "number"), "7");
  assert.equal(say(after, "MC Status"), "Pending");
  assert.equal(say(after, "MDCC Status"), "Issued");
});

test("a register that could not be read is said so, never shown as zero", () => {
  const sources = { ...EMPTY_BOQ_SOURCES, indents: null, tolerancePct: null };
  const unread = unreadBoqSources(sources);
  assert.deepEqual([...unread].sort(), ["indents", "tolerance"]);
  const [row] = rowsOf([line("1")], sources);
  assert.equal(say(row, "Indent Qty", "number", unread), "Not read");
  assert.equal(say(row, "Qty Reconciliation", "text", unread), "Not read");
  assert.equal(say(row, "PO Qty", "number", unread), "0");
});

test("only the registers the shown columns need are asked for", () => {
  assert.deepEqual([...boqSourcesForColumns(["Description", "QTY"])], []);
  assert.deepEqual([...boqSourcesForColumns(["MC Status"])].sort(), ["clearances", "purchaseOrders"]);
  assert.ok(boqSourcesForColumns(["Qty Reconciliation"]).has("tolerance"));
});

test("a section heading shows its words and no figures", () => {
  const [row] = rowsOf([
    { id: "h", "BOQ SL No": "14", Description: "BUS BAR", QTY: 0, Unit: "", "Total Amount": 5000, "Start Date": "2026-01-01" },
  ]);
  assert.equal(row.figures.heading, true);
  assert.equal(row.figures.ledger, null);
  assert.equal(say(row, "Description"), "BUS BAR");
  assert.equal(say(row, "BOQ SL No"), "14");
  for (const key of ["QTY", "Total Amount", "Indent Qty", "Qty Reconciliation", "Start Date"]) {
    assert.equal(say(row, key, "number"), "", key);
  }
});

test("missing values read as a dash, words in a number column stay visible", () => {
  const [row] = rowsOf([line("1", { QTY: "As required", "Budget Price": "", "Start Date": "15/01/2026", Custom: 1234567.5 })]);
  assert.equal(say(row, "QTY", "number"), "As required");
  assert.equal(say(row, "Budget Price", "number"), "—");
  assert.equal(say(row, "Total Budget Price", "number"), "—");
  assert.equal(say(row, "Start Date", "date"), "15/01/2026");
  assert.equal(say(row, "Custom", "number"), "12,34,567.5");
  assert.equal(say(row, "Nowhere"), "—");
});

test("dates keep their day, on screen and in Excel", () => {
  assert.equal(boqIsoDate(new Date(2026, 2, 31, 0, 0)), "2026-03-31");
  assert.equal(boqIsoDate({ toDate: () => new Date(2026, 2, 31, 23, 59) }), "2026-03-31");
  assert.equal(boqIsoDate("2026-03-31T00:00:00Z"), "2026-03-31");
  assert.equal(boqIsoDate("soon"), "");
  assert.equal(boqCellExport({ kind: "date", iso: "2026-03-31" }).toISOString(), "2026-03-31T00:00:00.000Z");
});

test("a scope check names the quantity it measures from: the survey's once there is one", () => {
  const said = (surveyedQty) =>
    reconcileBoqLine({ lane: "supply", boqQty: 100, surveyedQty, indentedQty: 130 }).exceptions.map(({ message }) => message);
  assert.match(said(undefined)[0], /\(BOQ 100\)/);
  assert.match(said(120)[0], /exceeds the approved scope of 120 \(surveyed 120\)/);
});

test("an exported check carries what it found", () => {
  const [row] = rowsOf([line("1")], { purchaseOrders: [{ status: "Issued", items: [{ boqItemId: "1", qty: 130 }] }] });
  const cell = boqCell(row, column("Qty Reconciliation"), nothing);
  assert.equal(boqCellText(cell), "Check (1)");
  assert.match(boqCellExport(cell), /^Check: .*130 exceeds the approved scope of 100/);
});

test("serials sort by segment, a heading before its lines", () => {
  const sorted = ["14.10", "14.2", "2", "14", "14.2.1", "10a", "9", "10"].sort(compareBoqSlNo);
  assert.deepEqual(sorted, ["2", "9", "10", "10a", "14", "14.2", "14.2.1", "14.10"]);
});

test("lines with nothing in the sorted column stay at the end both ways", () => {
  const rows = rowsOf([line("1", { "Budget Price": 5 }), line("2"), line("3", { "Budget Price": "1,000" })]);
  const order = (direction) => sortBoqRows(rows, column("Budget Price", "number"), direction, nothing).map((row) => row.id);
  assert.deepEqual(order("asc"), ["1", "3", "2"]);
  assert.deepEqual(order("desc"), ["3", "1", "2"]);
});

test("filters compare what the reader sees, invisible characters aside", () => {
  assert.equal(boqScopeKey("Sup\u200Bply\u00A0 "), "supply");
  const rows = rowsOf([line("1", { "Scope 2": "Supply\u200B" }), line("2", { "Scope 2": "Civil" })]);
  const only = filterBoqRows(rows, { ...NO_BOQ_FILTERS, "Scope 2": "supply" });
  assert.deepEqual(only.map((row) => row.id), ["1"]);
  assert.deepEqual(filterBoqRows(rows, { ...NO_BOQ_FILTERS, search: "item  2" }).map((row) => row.id), ["2"]);
});

test("a changed scope clears the narrower filters, and options follow it", () => {
  const rows = rowsOf([
    line("1", { "Category 1": "Panels" }),
    line("2", { "Scope 2": "Civil", "Category 1": "Foundation" }),
    line("3", { "Scope 2": "SUPPLY", "Category 1": "Cables" }),
  ]);
  const filters = withBoqFilter({ ...NO_BOQ_FILTERS, "Category 1": "Foundation" }, "Scope 2", "Supply");
  assert.equal(filters["Category 1"], "all");
  const options = boqFilterOptions(rows, filters);
  assert.deepEqual(options["Scope 2"], ["Civil", "Supply"]);
  assert.deepEqual(options["Category 1"], ["Cables", "Panels"]);
});

test("a lane written in Scope 1 is recognised", () => {
  const rows = rowsOf([line("1", { "Scope 1": "Supply", "Scope 2": "HT Panel" })]);
  assert.equal(isBoqLaneInScope1(rows, "supply"), true);
  assert.equal(isBoqLaneInScope1(rows, "Civil"), false);
  assert.equal(isBoqLaneInScope1(rows, "all"), false);
});

test("totals are the sum of the cells shown, headings aside", () => {
  const rows = rowsOf(
    [
      line("1", { "Budget Price": 8 }),
      line("2", { "Total Amount": "2,000" }),
      line("3", { "Unit Rate": "" }),
      { id: "h", Description: "SECTION", "Total Amount": 9999 },
    ],
    { jmcEntries: [{ items: [{ boqSlNo: "1", scope1: "Substation", scope2: "Supply", certifiedQty: 3 }] }] },
  );
  const totals = boqTotals(rows);
  assert.deepEqual(
    { lines: totals.lines, headings: totals.headings, unpriced: totals.unpriced, budgeted: totals.budgeted },
    { lines: 3, headings: 1, unpriced: 1, budgeted: 1 },
  );
  for (const key of ["Total Amount", "Total Budget Price", "JMC/MVAC Amount"]) {
    const shown = rows.reduce((sum, row) => {
      const cell = boqCell(row, column(key, "number"), nothing);
      return sum + (cell.kind === "number" ? cell.value : 0);
    }, 0);
    assert.equal(boqColumnTotal(key, totals), shown, key);
  }
  assert.equal(boqColumnTotal("QTY", totals), null);
  const filtered = filterBoqRows(rows, { ...NO_BOQ_FILTERS, attention: "unpriced" });
  assert.equal(filtered.length, totals.unpriced);
  assert.equal(filterBoqRows(rows, { ...NO_BOQ_FILTERS, attention: "unbudgeted" }).length, totals.lines - totals.budgeted);
});

test("a save writes only what changed", () => {
  const item = line("1", { variationApprovedQty: 5, bom: [{}], "Budget Price": 8, "Total Budget Price": 800, "F&I Price": 0 });
  const draft = { ...boqEditDraft(item), "Budget Price": "9", QTY: "100.0", Description: " Item 1 " };
  assert.deepEqual(boqChangedFields(item, draft), ["Budget Price"]);
  assert.deepEqual(boqEditPatch(item, draft), { "Budget Price": 9, "Total Budget Price": 900 });
  assert.deepEqual(boqEditPatch(line("1"), boqEditDraft(line("1"))), {});
});

test("a cleared or mistyped number is caught beside its field", () => {
  const item = line("1");
  const bad = { ...boqEditDraft(item), QTY: "12 or so", "Start Date": "2026-02-01" };
  assert.deepEqual(Object.keys(validateBoqDraft(item, bad)).sort(), ["End Date", "QTY"]);
  assert.deepEqual(validateBoqDraft(item, { ...boqEditDraft(item), "Unit Rate": "" }), {});
  const backwards = { ...boqEditDraft(item), "Start Date": "2026-02-01", "End Date": "2026-01-01" };
  assert.ok(validateBoqDraft(item, backwards)["End Date"]);
  // Words already stored in a number column are not the person's mistake to fix.
  const words = line("2", { QTY: "As required" });
  assert.deepEqual(validateBoqDraft(words, boqEditDraft(words)), {});
});

test("somebody else's change to the same field is a conflict, to another field it is not", () => {
  const opened = line("1");
  const draft = { ...boqEditDraft(opened), QTY: "120" };
  assert.deepEqual(boqEditConflicts(opened, { ...opened, QTY: 110 }, draft), ["QTY"]);
  assert.deepEqual(boqEditConflicts(opened, { ...opened, "Unit Rate": 11 }, draft), []);
});

test("a save keeps what others changed meanwhile, and prices from it", () => {
  const opened = line("1", { "Budget Price": 8, "Total Budget Price": 800 });
  const stored = { ...opened, QTY: 150, "Total Budget Price": 1200, Site: "Yard" };
  const draft = { ...boqEditDraft(opened), "Budget Price": "10" };
  assert.deepEqual(boqEditPatch(opened, draft, stored), { "Budget Price": 10, "Total Budget Price": 1500 });
  const carried = boqRebaseDraft(opened, stored, draft);
  assert.equal(carried["Budget Price"], "10");
  assert.equal(carried.QTY, "150");
  assert.equal(carried.Site, "Yard");
  assert.deepEqual(boqChangedFields(stored, carried), ["Budget Price"]);
});

test("a line named by an indent, an order or a drawing is in use", () => {
  const used = boqLinesInUse({
    indents: [{ status: "Rejected", items: [{ boqItemId: "a" }, {}] }],
    purchaseOrders: [{ items: [{ boqItemId: "b" }] }],
    drawings: [{ id: "c" }, { id: "x", boqItemId: "d" }],
  });
  assert.deepEqual([...used].sort(), ["a", "b", "c", "d", "x"]);
});

test("a total that is not quantity times rate is pointed out", () => {
  const item = line("1", { "Total Amount": 1000 });
  assert.equal(boqAmountMismatch(item, boqEditDraft(item)), null);
  assert.equal(boqAmountMismatch(item, { ...boqEditDraft(item), QTY: "120" }), 1200);
});

test("a serial already used in the same scopes is pointed out", () => {
  const items = [line("1"), line("2"), line("3", { "Scope 2": "Civil" })];
  const rows = rowsOf(items);
  assert.equal(boqSerialClash(rows, items[0], { ...boqEditDraft(items[0]), "ERP SL NO": "2" })?.id, "2");
  assert.equal(boqSerialClash(rows, items[0], { ...boqEditDraft(items[0]), "ERP SL NO": "3" }), null);
  assert.equal(boqSerialClash(rows, items[0], boqEditDraft(items[0])), null);
});

test("serials are found whatever casing the import used, the exact name first", () => {
  assert.equal(readBoqItem("1", { "Erp Sl No": "E1" })["ERP SL NO"], "E1");
  assert.equal(readBoqItem("1", { "Erp Sl No": "old", "ERP SL NO": "new" })["ERP SL NO"], "new");
  assert.equal(readBoqItem("doc", { id: "stray" }).id, "doc");
});
