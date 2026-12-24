/**
 * The Supply reports: filters, tables, and the same tables on paper and in Excel.
 *
 * Run: node --experimental-strip-types --test tests/project-management-supply-report.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  NO_SUPPLY_FILTERS,
  SUPPLY_NOT_NEEDED,
  SUPPLY_REPORTS,
  buildSupplyReport,
  filterSupplyLines,
  parseSupplyReport,
  sortSupplyLines,
  supplyCellText,
  supplyFilterText,
  supplyFlags,
  supplyLinesAbout,
  supplyReportAsked,
  supplyReportFigures,
  supplyReportFindings,
  supplyReportNote,
  supplyReportOptions,
  supplyReportPrint,
  supplyReportQuery,
  supplyReportSheets,
  supplyReportStats,
  supplyReportTotals,
} from "../src/lib/project-management-supply-report.ts";

const TODAY = "2026-12-23";
const EVERYTHING = new Set();

const line = (over = {}) => ({
  poId: "po1",
  poNumber: "PO/2026-27/0009",
  poLineId: "a",
  boqSlNo: "1.1",
  itemDescription: "Tower structure type DD",
  unit: "MT",
  vendorId: "v1",
  vendorName: "Apex Steel",
  rate: 1000,
  orderedQty: 100,
  cancelledQty: 0,
  acceptedQtyByGate: { mc: 60, inspection: 50, mdcc: 0, di: 0, grn: 0, mvac: 0 },
  inFlightQtyByGate: { mdcc: 40 },
  rejectedQtyByGate: { inspection: 10 },
  firstAcceptedDateByGate: { mc: "2026-10-10", inspection: "2026-10-18" },
  oldestOpenDateByGate: { mdcc: "2026-11-01" },
  poDate: "2026-10-01",
  poEndDate: "2026-12-01",
  blockingObservationCount: 0,
  shortQty: 0,
  damagedQty: 0,
  ...over,
});

const tower = line();
/** Needs no inspection: cleared, dispatched and received, a little of it short. */
const cement = line({
  poId: "po2",
  poNumber: "PO/2026-27/0010",
  boqSlNo: "2.4",
  itemDescription: "Cement OPC 53",
  unit: "Bags",
  vendorId: "",
  vendorName: "",
  rate: 10,
  orderedQty: 50,
  directPath: true,
  acceptedQtyByGate: { mc: 50, inspection: 0, mdcc: 0, di: 50, grn: 45, mvac: 0 },
  inFlightQtyByGate: {},
  rejectedQtyByGate: { grn: 5 },
  firstAcceptedDateByGate: { mc: "2026-11-05", di: "2026-11-15", grn: "2026-11-20" },
  oldestOpenDateByGate: {},
  poDate: "2026-11-02",
  poEndDate: "2027-01-31",
  shortQty: 5,
});
const lines = [tower, cement];
const input = (over = {}) => ({ lines, unread: EVERYTHING, today: TODAY, ...over });
const rowsOf = (key, over) =>
  Object.fromEntries(buildSupplyReport(key, input(over)).rows.map((row) => [row.id, row]));
const cellsOf = (key, over) =>
  Object.fromEntries(Object.entries(rowsOf(key, over)).map(([id, row]) => [id, row.cells]));

test("an address that names no report opens the pipeline", () => {
  assert.equal(parseSupplyReport("vendors"), "vendors");
  assert.equal(parseSupplyReport("lines"), "lines");
  assert.equal(parseSupplyReport("nonsense"), "pipeline");
  assert.equal(parseSupplyReport(null), "pipeline");
});

test("every column of every report has a cell in every row", () => {
  for (const { key } of SUPPLY_REPORTS) {
    const { columns, rows } = buildSupplyReport(key, input());
    assert.ok(rows.length, key);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row.cells).sort(), columns.map((column) => column.key).sort(), key);
      assert.ok(!Object.values(row.cells).some((value) => value === undefined || Number.isNaN(value)), key);
    }
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, `${key}: one id for each row`);
  }
});

test("what waits at a gate is split into what is still to raise and what awaits a decision", () => {
  const { rows } = buildSupplyReport("stuck", input());
  assert.deepEqual(rows.map((row) => row.id).slice(0, 2), ["mdcc", "mc"], "most value first");
  const mdcc = rows[0];
  assert.deepEqual(mdcc.cells, {
    step: "MDCC",
    owner: "Client",
    lines: 1,
    waiting: 50_000,
    unraised: 10_000,
    awaiting: 40_000,
    oldest: 52,
    average: 52,
  });
  assert.deepEqual(mdcc.behind, { about: "mdcc" });
  const { di } = rowsOf("stuck");
  assert.equal(di.cells.waiting, 0);
  assert.equal(di.behind, undefined, "there are no lines to show");
});

test("the total of what waits is what the client has not accepted yet", () => {
  const totals = supplyReportTotals(buildSupplyReport("stuck", input()));
  assert.equal(totals.waiting, supplyReportFigures(input()).openValue);
  assert.equal(totals.waiting, 100_500);
});

test("a figure that needs a register nobody could read is blank, not zero", () => {
  const unread = new Set(["grn"]);
  const { grn, mvac, di } = cellsOf("pipeline", { unread });
  assert.deepEqual([grn.share, grn.through, grn.lines, grn.waiting, grn.awaiting], [null, null, null, null, null]);
  assert.equal(mvac.through, 0, "what the MVACs accepted is known");
  assert.equal(mvac.waiting, null, "what waits for them is not");
  assert.equal(di.waiting, 0);

  const [apex] = buildSupplyReport("vendors", input({ unread })).rows;
  assert.deepEqual([apex.cells.lead, apex.cells.overdue, apex.cells.short, apex.cells.observations], [null, null, null, null]);
  assert.equal(apex.cells.accepted, 0);
  const [towerRow] = buildSupplyReport("lines", input({ unread })).rows;
  assert.deepEqual([towerRow.cells.grn, towerRow.cells.short, towerRow.cells.mvac], [null, null, 0]);

  const figures = supplyReportFigures({ lines, unread });
  assert.equal(figures.awaitingValue, null);
  assert.equal(figures.leadDays, null);
  assert.equal(figures.acceptedValue, 0);

  const totals = supplyReportTotals(buildSupplyReport("stuck", input({ unread })));
  assert.deepEqual(totals, {}, "a total with a part missing is not one");
});

test("without the BOQ nobody can say which items skip inspection", () => {
  const unread = new Set(["boq", "indent"]);
  const { mc, inspection, mdcc, di, grn } = cellsOf("stuck", { unread });
  assert.deepEqual([inspection.waiting, mdcc.waiting, di.waiting], [null, null, null]);
  assert.equal(mc.waiting, 40_000);
  assert.equal(grn.waiting, 50);
  assert.ok(buildSupplyReport("lines", input({ unread })).rows.every((row) => row.cells.slNo === null));
});

test("a gate an item never passes says so", () => {
  const [towerRow, cementRow] = buildSupplyReport("lines", input()).rows;
  assert.equal(cementRow.cells.inspection, SUPPLY_NOT_NEEDED);
  assert.equal(cementRow.cells.mdcc, SUPPLY_NOT_NEEDED);
  assert.equal(cementRow.cells.di, 50);
  assert.equal(towerRow.cells.mdcc, 0);
  assert.equal(supplyCellText(cementRow.cells.mdcc, "quantity"), "n/a");
});

test("an item that needs no inspection has its own step from clearance to dispatch", () => {
  const steps = cellsOf("cycle");
  assert.deepEqual(Object.keys(steps), [
    "ordered-mc", "mc-inspection", "inspection-mdcc", "mdcc-di", "mc-di", "di-grn", "grn-mvac",
  ]);
  assert.equal(steps["mc-di"].usual, 10);
  assert.equal(steps["mc-di"].lines, 1);
  assert.equal(steps["mdcc-di"].usual, null, "nobody has finished it, which is not nought days");
  assert.ok(!("mc-di" in cellsOf("cycle", { lines: [tower] })), "not listed when no item skips inspection");
});

test("a vendor nothing has been checked for has no share turned down", () => {
  const untouched = line({ vendorId: "v9", vendorName: "Zenith", acceptedQtyByGate: {}, rejectedQtyByGate: {} });
  const { v1, v9, "—": nobody } = cellsOf("vendors", { lines: [...lines, untouched] });
  assert.equal(v1.notAcceptedPct, 17);
  assert.equal(v9.notAcceptedPct, null);
  assert.equal(nobody.vendor, "No vendor named");
  assert.equal(nobody.short, 1);
});

test("a search looks at the order, the item, the vendor and the SL No, every word of it", () => {
  const found = (filters) => filterSupplyLines(lines, { ...NO_SUPPLY_FILTERS, ...filters }).map((entry) => entry.poId);
  assert.deepEqual(found({}), ["po1", "po2"]);
  assert.deepEqual(found({ search: "  APEX  tower " }), ["po1"]);
  assert.deepEqual(found({ search: "apex cement" }), []);
  assert.deepEqual(found({ search: "2.4" }), ["po2"]);
  assert.deepEqual(found({ search: "0010" }), ["po2"]);
  assert.deepEqual(found({ vendor: "v1" }), ["po1"]);
  assert.deepEqual(found({ vendor: "—" }), ["po2"], "the lines with no vendor are one of the choices");
  assert.deepEqual(found({ po: "po2" }), ["po2"]);
});

test("a range of dates holds both its ends, whichever was picked first", () => {
  const undated = line({ poId: "po3", poDate: undefined });
  const found = (from, to) =>
    filterSupplyLines([...lines, undated], { ...NO_SUPPLY_FILTERS, from, to }).map((entry) => entry.poId);
  assert.deepEqual(found("2026-10-01", "2026-11-02"), ["po1", "po2"]);
  assert.deepEqual(found("2026-11-02", "2026-10-01"), ["po1", "po2"]);
  assert.deepEqual(found("2026-10-02", ""), ["po2"]);
  assert.deepEqual(found("", "2026-10-31"), ["po1"], "an order with no date is in no range");
  assert.deepEqual(found("", ""), ["po1", "po2", "po3"]);
});

test("the lines behind a gate or an exception can be listed", () => {
  const flags = supplyFlags(input());
  const about = (what) => supplyLinesAbout(lines, what, flags).map((entry) => entry.poId);
  assert.deepEqual(about(""), ["po1", "po2"]);
  assert.deepEqual(about("mdcc"), ["po1"]);
  assert.deepEqual(about("di"), []);
  assert.deepEqual(about("grn"), ["po2"], "what came short is still to be received");
  assert.deepEqual(about("mvac"), ["po2"]);
  assert.deepEqual(about("po-overdue"), ["po1"], "the cement is neither late nor undelivered");
  assert.deepEqual(about("grn-discrepancy"), ["po2"]);
  assert.deepEqual(about("something-that-has-gone"), []);
  for (const { id, cells, behind } of buildSupplyReport("exceptions", input()).rows) {
    assert.equal(about(behind.about).length, cells.lines, id);
  }
  for (const { cells, behind } of buildSupplyReport("stuck", input()).rows) {
    if (behind) assert.equal(about(behind.about).length, cells.lines, behind.about);
  }
});

test("a line that does not name its vendor takes the name from another of the vendor's, or says there is none", () => {
  const unnamed = line({ poLineId: "b", vendorName: "" });
  const { rows } = buildSupplyReport("lines", input({ lines: [unnamed, tower, cement] }));
  assert.deepEqual(rows.map((row) => row.cells.vendor), ["Apex Steel", "Apex Steel", "No vendor named"]);
});

test("a line cancelled in full is not late", () => {
  const gone = line({ poLineId: "z", cancelledQty: 100, acceptedQtyByGate: {} });
  assert.ok(supplyFlags(input({ lines: [gone] })).every((flag) => flag.id !== "po-overdue"));
  assert.equal(cellsOf("vendors", { lines: [gone] }).v1.overdue, 0);
  assert.equal(buildSupplyReport("lines", input({ lines: [gone] })).rows[0].isLate, false);
});

test("a late line is marked, unless the receipts could not be read", () => {
  const late = (over) => buildSupplyReport("lines", input(over)).rows.map((row) => row.isLate);
  assert.deepEqual(late({}), [true, false]);
  assert.deepEqual(late({ unread: new Set(["grn"]) }), [false, false]);
});

test("only what there is can be filtered on, and only what is known", () => {
  const options = supplyReportOptions(input(), supplyFlags(input()));
  assert.deepEqual(options.vendors.map((option) => option.label), ["Apex Steel", "No vendor named"]);
  assert.deepEqual(options.purchaseOrders.map((option) => option.value), ["po1", "po2"]);
  assert.deepEqual(options.waiting.map((option) => option.value), ["mc", "inspection", "mdcc", "grn", "mvac"]);
  assert.ok(options.flagged.some((option) => option.value === "stalled-mdcc"));

  const partly = supplyReportOptions(input({ unread: new Set(["grn"]) }), []);
  assert.deepEqual(partly.waiting.map((option) => option.value), ["mc", "inspection", "mdcc"]);
});

test("the filters in force are spelled out for whoever reads the page later", () => {
  const options = supplyReportOptions(input(), supplyFlags(input()));
  const text = (filters) =>
    supplyFilterText({ ...NO_SUPPLY_FILTERS, ...filters }, options).map(({ label, value }) => `${label}: ${value}`);
  assert.deepEqual(text({}), []);
  assert.deepEqual(text({ vendor: "v1", about: "mdcc" }), ["Order lines: Waiting at MDCC", "Vendor: Apex Steel"]);
  assert.deepEqual(text({ about: "po-overdue" }), ["Order lines: Purchase orders past their completion date"]);
  assert.equal(text({ from: "2026-12-01" })[0], `PO date: From ${supplyCellText("2026-12-01", "date")}`);
  assert.equal(
    text({ from: "2026-12-31", to: "2026-12-01", po: "po2", search: " moose " }).join("; "),
    `Purchase order: PO/2026-27/0010; PO date: ${supplyCellText("2026-12-01", "date")} to ${supplyCellText("2026-12-31", "date")}; Search: moose`,
  );
});

test("the address brings the page back as it was left", () => {
  const filters = { ...NO_SUPPLY_FILTERS, search: " moose ", vendor: "v 1&2", from: "2026-12-01", about: "po-overdue" };
  const query = supplyReportQuery("?project=m1&view=vendors&po=old", { view: "lines", filters, sort: "due" });
  const params = new URLSearchParams(query);
  assert.equal(params.get("project"), "m1", "what else is in it stays");
  assert.equal(params.get("view"), "lines");
  assert.equal(params.has("po"), false, "a filter taken off leaves the address");
  assert.deepEqual(supplyReportAsked(params), {
    view: "lines",
    filters: { ...filters, search: "moose" },
    sort: "due",
  });

  const plain = { view: "pipeline", filters: NO_SUPPLY_FILTERS, sort: "newest" };
  assert.equal(supplyReportQuery(query, plain), "project=m1", "what is usual is not written");
  assert.deepEqual(supplyReportAsked(new URLSearchParams("view=x&from=yesterday&sort=sideways")), plain);
});

test("the lines of an order stay together, and a missing date goes last", () => {
  const second = line({ poLineId: "b", rate: 5 });
  const undated = line({ poId: "po4", poNumber: "PO/4", poDate: "", poEndDate: "" });
  const all = [tower, second, undated, cement];
  const order = (sort) => sortSupplyLines(all, sort).map((entry) => `${entry.poId}${entry.poLineId}`);
  assert.deepEqual(order("newest"), ["po2a", "po1a", "po1b", "po4a"]);
  assert.deepEqual(order("due"), ["po1a", "po1b", "po2a", "po4a"]);
  assert.deepEqual(order("value"), ["po1a", "po4a", "po2a", "po1b"]);
  assert.equal(all[0], tower, "the list given is left as it was");
});

test("the first things to look at are named only when every register was read", () => {
  const [stuck, slowest] = supplyReportFindings(input());
  assert.equal(stuck.title, "Most value is waiting at MDCC");
  assert.equal(stuck.detail, "₹50 K on 1 line, 52 days on average");
  assert.equal(stuck.about, "mdcc");
  assert.equal(slowest.title, "Slowest step: Cleared to manufacture → Dispatched");
  assert.equal(slowest.detail, "Usually 10 days, from 1 line");
  assert.deepEqual(supplyReportFindings(input({ unread: new Set(["mvac"]) })), []);
  assert.deepEqual(supplyReportFindings(input({ lines: [] })), []);
});

test("a report says what it measures, and about skipped steps only when an item skips one", () => {
  for (const { key } of SUPPLY_REPORTS) assert.ok(supplyReportNote(key, []).length > 40, key);
  assert.match(supplyReportNote("lines", [tower, cement]), /“n\/a” is a step/);
  assert.doesNotMatch(supplyReportNote("lines", [tower]), /n\/a/);
  assert.match(supplyReportNote("exceptions", []), /waited 21 days, and is critical from 42/);
});

test("the slowest step and the number of critical exceptions stand beside the title", () => {
  const statsOf = (key, over) => supplyReportStats(buildSupplyReport(key, input(over)));
  assert.deepEqual(statsOf("cycle"), [
    { label: "at the slowest step, Cleared to manufacture → Dispatched", value: "10 days", tone: "flag" },
  ]);
  assert.deepEqual(statsOf("cycle", { lines: [line({ firstAcceptedDateByGate: {} })] }), [], "nothing measured");
  assert.deepEqual(statsOf("exceptions"), [
    { label: "critical", value: "2", tone: "flag" },
    { label: "warning", value: "1" },
  ]);
  assert.deepEqual(statsOf("exceptions", { lines: [] }), []);
  assert.deepEqual(statsOf("pipeline"), []);
});

test("a cell reads the same everywhere", () => {
  assert.equal(supplyCellText(null, "money"), "—");
  assert.equal(supplyCellText("", "text"), "—");
  assert.equal(supplyCellText(0, "money"), "₹0");
  assert.equal(supplyCellText(521345678.4, "money"), "₹52,13,45,678");
  assert.equal(supplyCellText(98500, "rate"), "₹98,500.00");
  assert.equal(supplyCellText(45, "percent"), "45%");
  assert.equal(supplyCellText(20.5, "count"), "20.5");
  assert.equal(supplyCellText(48000.125, "quantity"), "48,000.125");
  assert.equal(supplyCellText("not a day", "date"), "not a day");
});

test("paper leaves out what it has no room for, and adds up what adds up", () => {
  const table = buildSupplyReport("lines", input());
  const { columns, rows, totals } = supplyReportPrint(table);
  const keys = columns.map((column) => column.key);
  assert.ok(!keys.includes("rate") && !keys.includes("poDate"));
  assert.ok(keys.includes("vendor") && keys.includes("due"));
  assert.equal(columns.find((column) => column.key === "value").align, "right");
  assert.equal(rows[0].value, "₹1,00,000");
  assert.deepEqual(totals, { po: "Total", value: "₹1,00,500" });
  assert.equal(supplyReportPrint(buildSupplyReport("pipeline", input())).totals, undefined, "steps do not add up");
});

test("the file has every report as filtered, the open one first, with real numbers and days", () => {
  const sheets = supplyReportSheets("vendors", input({ lines: [tower] }), [{ label: "Project", value: "Line A" }]);
  assert.deepEqual(sheets.map((sheet) => sheet.name), [
    "Vendor scorecard", "Pipeline", "Where value is stuck", "Cycle time", "Exceptions", "Order lines", "About this file",
  ]);
  assert.ok(sheets.every((sheet) => sheet.name.length <= 31 && !/[[\]:*?/\\]/.test(sheet.name)));
  const orderLines = sheets.at(-2);
  assert.equal(orderLines.rows.length, 1);
  const [row] = orderLines.rows;
  assert.equal(row.rate, 1000);
  assert.equal(row.poDate.toISOString(), "2026-10-01T00:00:00.000Z");
  assert.ok(orderLines.columns.some((column) => column.header === "Order value (INR)" && column.numFmt));
  const [project, ...notes] = sheets.at(-1).rows;
  assert.deepEqual(project, { label: "Project", value: "Line A" });
  assert.deepEqual(notes.map((note) => note.label), SUPPLY_REPORTS.map((report) => report.label));
});
