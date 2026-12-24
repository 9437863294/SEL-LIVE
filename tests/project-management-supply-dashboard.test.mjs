import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSupplyDashboard,
  lapsedClearances,
  overdueDispatches,
} from "../src/lib/project-management-supply-dashboard.ts";
import { buildSupplyLedgers, supplyPoLineKey } from "../src/lib/project-management-supply-ledger.ts";
import { supplyTotalText } from "../src/lib/project-management-supply-register.ts";

const TODAY = "2026-12-23";

const poLine = (poLineId, unit, upstreamQty) => ({
  poId: "po1",
  poNumber: "PO/1",
  poLineId,
  itemDescription: `Item ${poLineId}`,
  unit,
  orderedQty: 1000,
  upstreamQty,
});
const document = (id, over = {}) => ({
  id,
  stage: "mdcc",
  docNumber: `MDCC-${id}`,
  globalProjectId: "gp",
  docDate: "2026-12-01",
  status: "Completed",
  revision: 0,
  ...over,
});
const item = (docId, poLineId, unit, presentedQty, acceptedQty, over = {}) => ({
  id: `${docId}-${poLineId}`,
  docId,
  stage: "mdcc",
  poId: "po1",
  poNumber: "PO/1",
  poLineId,
  itemDescription: `Item ${poLineId}`,
  unit,
  presentedQty,
  ...(acceptedQty === undefined ? { status: "Pending" } : { acceptedQty, status: "Accepted" }),
  ...over,
});
const stateOf = (stage, poLines, docs, items) => ({
  docs,
  items,
  ledgers: buildSupplyLedgers(stage, poLines, items, docs),
});

const LINES = [poLine("a", "MT", 100), poLine("b", "Nos", 500), poLine("c", "Nos", 50), poLine("d", "Nos", 0)];

test("quantities stay apart by unit, and drafts and cancelled documents count for nothing", () => {
  const docs = [
    document("1", { decidedDate: "2026-12-05" }),
    document("2", { status: "Draft" }),
    document("3", { status: "Cancelled" }),
    document("4", { status: "Open", docDate: "2026-12-13" }),
  ];
  const items = [
    item("1", "a", "MT", 60, 50),
    item("1", "b", "Nos", 200, 200),
    item("2", "b", "Nos", 300),
    item("3", "a", "MT", 40, 40, { status: "Cancelled" }),
    item("4", "a", "MT", 10),
    item("4", "c", "Nos", 50),
  ];
  const board = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, items), TODAY);

  assert.deepEqual(
    [board.raised, board.drafts, board.cancelled, board.awaiting, board.completed],
    [2, 1, 1, 1, 1],
  );
  assert.equal(supplyTotalText(board.totals, "acceptedQty"), "50 MT + 200 Nos");
  assert.equal(supplyTotalText(board.totals, "notAcceptedQty"), "10 MT");
  // Line d has been handed nothing, so only its state is counted.
  assert.deepEqual(board.units, [
    { unit: "MT", handedDownQty: 100, acceptedQty: 50, heldQty: 10, availableQty: 40 },
    { unit: "Nos", handedDownQty: 550, acceptedQty: 200, heldQty: 50, availableQty: 300 },
  ]);
});

test("every order line is counted once", () => {
  const docs = [document("1"), document("2", { status: "Open" })];
  const items = [item("1", "b", "Nos", 500, 500), item("2", "c", "Nos", 50)];
  const board = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, items), TODAY);
  assert.deepEqual(board.lines, { ready: 1, done: 1, held: 1, waiting: 1 });
});

test("a line that needs no MDCC waits for none, and is counted once something on it was inspected", () => {
  const skips = { ...poLine("e", "Nos", 0), directPath: true };
  const inspected = { ...poLine("f", "Nos", 5), directPath: true };
  const counted = (stage, lines) => buildSupplyDashboard(stage, stateOf(stage, lines, [], []), TODAY).lines;
  assert.deepEqual(counted("mdcc", [...LINES, skips]), { ready: 3, done: 0, held: 0, waiting: 1 });
  assert.deepEqual(counted("mdcc", [inspected]), { ready: 1, done: 0, held: 0, waiting: 0 });
  // Its dispatch does wait: for the manufacturing clearance.
  assert.deepEqual(counted("di", [skips]), { ready: 0, done: 0, held: 0, waiting: 1 });
});

test("a document cancelled after part of it was recorded is still counted, for what it kept", () => {
  const docs = [document("1", { status: "Cancelled", decidedDate: "2026-12-05" })];
  const items = [item("1", "a", "MT", 60, 50), item("1", "b", "Nos", 200, undefined, { status: "Cancelled" })];
  const board = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, items), TODAY);
  assert.deepEqual([board.raised, board.cancelled, board.completed], [1, 0, 1]);
  assert.equal(supplyTotalText(board.totals, "acceptedQty"), "50 MT");
  assert.equal(board.units[0].acceptedQty, 50);
});

test("a document with no usable date does not turn the longest wait into NaN", () => {
  const docs = [document("1", { status: "Open", docDate: undefined })];
  const board = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, [item("1", "a", "MT", 5)]), TODAY);
  assert.equal(board.awaiting, 1);
  assert.equal(board.oldestWait, null);
  assert.equal(board.longWaits, 0);
});

test("a wait is long past seven days, not on the seventh", () => {
  const docs = [
    document("1", { status: "Open", docDate: "2026-12-16" }),
    document("2", { status: "Open", docDate: "2026-12-15" }),
    document("3", { docDate: "2026-10-01" }),
  ];
  const items = [item("1", "a", "MT", 5), item("2", "b", "Nos", 5), item("3", "c", "Nos", 5, 5)];
  const board = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, items), TODAY);
  assert.equal(board.oldestWait, 8);
  assert.equal(board.longWaits, 1);
});

test("six months are listed across the turn of a year, each with what was raised and accepted", () => {
  const docs = [
    document("1", { docDate: "2026-12-01", decidedDate: "2027-01-04" }),
    document("2", { docDate: "2027-01-31", status: "Open" }),
    document("3", { docDate: "2025-01-10" }),
  ];
  const items = [item("1", "a", "MT", 10, 10), item("1", "b", "Nos", 10, 0, { status: "Rejected" }), item("2", "a", "MT", 5)];
  const { months } = buildSupplyDashboard("mdcc", stateOf("mdcc", LINES, docs, items), "2027-01-31");
  assert.deepEqual(
    months.map((month) => month.key),
    ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"],
  );
  assert.deepEqual(months.map((month) => month.raised), [0, 0, 0, 0, 1, 1]);
  assert.deepEqual(months.map((month) => month.linesAccepted), [0, 0, 0, 0, 0, 1]);
});

test("a certificate past its date is lapsed only while something on it has not gone", () => {
  const early = document("early", { decidedDate: "2026-10-01", meta: { validUntil: "2026-11-30" } });
  const late = document("late", { decidedDate: "2026-12-10", meta: { validUntil: "2027-06-30" } });
  const cleared = {
    docs: [late, early],
    items: [item("late", "a", "MT", 40, 40), item("early", "a", "MT", 60, 60)],
  };
  const dispatched = (acceptedQty) => ({
    ledgers: new Map([[supplyPoLineKey("po1", "a"), { acceptedQty, inFlightQty: 0 }]]),
  });

  assert.deepEqual(lapsedClearances(cleared, dispatched(20), TODAY), [{ id: "early", docNumber: "MDCC-early" }]);
  // What has gone went on the older certificate, so the balance left is the later one's.
  assert.deepEqual(lapsedClearances(cleared, dispatched(60), TODAY), []);
  assert.deepEqual(lapsedClearances(cleared, { ledgers: new Map() }, "2026-11-30"), []);
});

test("an instruction is overdue only while it is still to be dispatched", () => {
  const by = (dispatchBy) => ({ meta: { dispatchBy } });
  const docs = [
    document("1", { status: "Open", ...by("2026-12-22") }),
    document("2", { status: "Open", ...by("2026-12-23") }),
    document("3", { status: "Completed", ...by("2026-12-01") }),
    document("4", { status: "Open", ...by("next week") }),
    document("5", { status: "Open" }),
  ];
  assert.deepEqual(overdueDispatches(docs, TODAY), ["MDCC-1"]);
});
