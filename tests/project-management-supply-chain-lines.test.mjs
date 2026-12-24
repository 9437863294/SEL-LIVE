/**
 * The join behind the Supply hub and the Supply reports, and what is worked out from it.
 *
 * Run: node --experimental-strip-types --test tests/project-management-supply-chain-lines.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { buildSupplyChainLines, unreadRegisterNames } from "../src/lib/project-management-supply-chain-lines.ts";
import {
  buildSupplyBottlenecks,
  buildSupplyExceptions,
  buildSupplyFunnel,
  buildSupplyHeadline,
  buildSupplyVendorScores,
  supplyGateAbove,
  supplyWaitingQty,
  trustedSupplyExceptions,
} from "../src/lib/project-management-supply-analytics.ts";

const TODAY = new Date(2026, 11, 23);

const order = (over = {}) => ({
  id: "po1",
  poNumber: "PO/1",
  poDate: "2026-10-01",
  endDate: "2026-12-01",
  vendorId: "v1",
  vendorName: "Apex Steel",
  status: "Issued",
  items: [
    { poLineId: "a", description: "Tower", unit: "MT", qty: 100, rate: 1000, boqItemId: "b1" },
    { poLineId: "b", description: "Cement", unit: "Bags", qty: 50, rate: 10, boqItemId: "b2" },
  ],
  ...over,
});
const boqItems = [
  { id: "b1", "BOQ SL No": "1.1", "Inspection Required": "Yes" },
  { id: "b2", "SL. No.": "2.4", "Inspection Required": " no " },
];
const on = (parent, line, rest) => ({ id: `${Object.values(parent)[0]}-${line}`, poId: "po1", poLineId: line, ...parent, ...rest });
const records = {
  purchaseOrders: [order()],
  boqItems,
  mc: {
    headers: [
      { id: "m1", status: "Approved", mcDate: "2026-10-10" },
      { id: "m2", status: "Partially Approved", mcDate: "2026-10-20" },
    ],
    items: [
      on({ mcId: "m1" }, "a", { currentMcQty: 60, status: "Approved" }),
      on({ mcId: "m2" }, "a", { currentMcQty: 10, status: "Rejected" }),
      on({ mcId: "m1" }, "b", { currentMcQty: 50, status: "Approved" }),
    ],
  },
  inspection: {
    headers: [
      { id: "c1", status: "Completed", callDate: "2026-10-15", inspectionDate: "2026-10-18" },
      { id: "c2", status: "Draft", callDate: "2026-10-25" },
    ],
    items: [
      on({ callId: "c1" }, "a", { offeredQty: 60, acceptedQty: 50, status: "Passed" }),
      on({ callId: "c2" }, "a", { offeredQty: 5, status: "Pending" }),
    ],
  },
  stages: {
    mdcc: {
      headers: [{ id: "d1", status: "Open", docDate: "2026-11-01" }],
      items: [on({ docId: "d1" }, "a", { stage: "mdcc", presentedQty: 40, status: "Pending" })],
    },
    di: { headers: [], items: [] },
    grn: { headers: [], items: [] },
    mvac: { headers: [], items: [] },
  },
};
const lines = buildSupplyChainLines(records);
const [tower, cement] = lines;

test("each order line carries what every gate has done to it, and when", () => {
  assert.equal(lines.length, 2);
  assert.deepEqual(tower.acceptedQtyByGate, { mc: 60, inspection: 50, mdcc: 0, di: 0, grn: 0, mvac: 0 });
  assert.deepEqual(tower.inFlightQtyByGate, { mc: 0, inspection: 0, mdcc: 40, di: 0, grn: 0, mvac: 0 });
  assert.equal(tower.rejectedQtyByGate.inspection, 10);
  assert.deepEqual(tower.firstAcceptedDateByGate, { mc: "2026-10-10", inspection: "2026-10-18" });
  assert.equal(tower.boqSlNo, "1.1");
  assert.equal(cement.boqSlNo, "2.4", "the older BOQ column name is read too");
  assert.equal(tower.rate, 1000);
});

test("only what is out for a decision is waiting on somebody", () => {
  // The turned-down clearance line and the draft inspection call are not; the open MDCC is.
  assert.deepEqual(tower.oldestOpenDateByGate, { mdcc: "2026-11-01" });
  const stalled = buildSupplyExceptions(lines, { today: TODAY }).filter((entry) => entry.id.startsWith("stalled-"));
  assert.deepEqual(stalled.map((entry) => entry.id), ["stalled-mdcc"]);
  assert.equal(stalled[0].title, "MDCCs waiting 21 days or more");
  assert.equal(stalled[0].value, 40_000);
});

test("drafts and cancelled orders are not supply", () => {
  for (const status of ["Draft", "Cancelled", undefined]) {
    assert.deepEqual(buildSupplyChainLines({ purchaseOrders: [order({ status })], boqItems }), []);
  }
  assert.equal(buildSupplyChainLines({ purchaseOrders: [order({ status: "Received" })], boqItems }).length, 2);
  assert.deepEqual(buildSupplyChainLines({ purchaseOrders: [order({ items: undefined })], boqItems }), []);
});

test("a gate that was not read has no figure, which is not zero", () => {
  const [line] = buildSupplyChainLines({ ...records, inspection: undefined, stages: { di: records.stages.di } });
  assert.deepEqual(line.acceptedQtyByGate, { mc: 60, di: 0 });
  assert.equal("inspection" in line.inFlightQtyByGate, false);
});

test("the same material on two lines of one order stays apart", () => {
  const twice = order({
    items: [
      { poLineId: "x", description: "Conductor", unit: "km", qty: 10, rate: 1 },
      { poLineId: "y", description: "Conductor", unit: "km", qty: 20, rate: 1 },
    ],
  });
  const [first, second] = buildSupplyChainLines({
    purchaseOrders: [twice],
    boqItems: [],
    mc: { headers: records.mc.headers, items: [on({ mcId: "m1" }, "y", { currentMcQty: 20, status: "Approved" })] },
  });
  assert.equal(first.acceptedQtyByGate.mc, 0);
  assert.equal(second.acceptedQtyByGate.mc, 20);
  assert.equal(first.directPath, false, "an item that is not on the BOQ takes the normal path");
});

test("shortage, damage and open observations are counted from live documents only", () => {
  const seen = (closed, severity) => ({ punchId: severity, severity, closed, description: "", raisedDate: "" });
  const grn = {
    headers: [
      { id: "g1", status: "Completed", docDate: "2026-12-01" },
      { id: "g2", status: "Cancelled", docDate: "2026-12-02" },
    ],
    items: [
      on({ docId: "g1" }, "a", {
        stage: "grn",
        presentedQty: 30,
        acceptedQty: 25,
        shortQty: 3,
        damagedQty: 2,
        status: "Accepted",
        observations: [seen(false, "Major"), seen(true, "Critical"), seen(false, "Minor")],
      }),
      on({ docId: "g2" }, "a", { stage: "grn", presentedQty: 9, shortQty: 9, status: "Cancelled" }),
      on({ docId: "gone" }, "a", { stage: "grn", presentedQty: 9, shortQty: 9, status: "Accepted", acceptedQty: 0 }),
    ],
  };
  const received = buildSupplyChainLines({ ...records, stages: { ...records.stages, grn } });
  assert.equal(received[0].shortQty, 3);
  assert.equal(received[0].damagedQty, 2);
  assert.equal(received[0].blockingObservationCount, 1);
  assert.equal(received[0].firstAcceptedDateByGate.grn, "2026-12-01", "the document's own date when none was recorded");
  const [vendor] = buildSupplyVendorScores(received, TODAY);
  assert.equal(vendor.shortLineCount, 1);
  assert.equal(vendor.damagedLineCount, 1);
});

test("a receipt cancelled after part of it was recorded still counts for that part", () => {
  const grn = {
    headers: [{ id: "g1", status: "Cancelled", docDate: "2026-12-01", decidedDate: "2026-12-03" }],
    items: [
      on({ docId: "g1" }, "a", {
        stage: "grn",
        presentedQty: 30,
        acceptedQty: 27,
        shortQty: 3,
        status: "Accepted",
      }),
      on({ docId: "g1" }, "a", { stage: "grn", presentedQty: 9, status: "Cancelled" }),
    ],
  };
  const [received] = buildSupplyChainLines({ ...records, stages: { ...records.stages, grn } });
  assert.equal(received.acceptedQtyByGate.grn, 27);
  assert.ok(!received.inFlightQtyByGate.grn);
  assert.equal(received.shortQty, 3);
  assert.equal(received.firstAcceptedDateByGate.grn, "2026-12-03");
});

test("an item that needs no inspection goes from clearance straight to dispatch", () => {
  assert.equal(tower.directPath, false);
  assert.equal(cement.directPath, true);
  assert.equal(supplyGateAbove(cement, "inspection"), null);
  assert.equal(supplyGateAbove(cement, "mdcc"), null);
  assert.equal(supplyGateAbove(cement, "di"), "mc");
  assert.equal(supplyGateAbove(cement, "grn"), "di");
  assert.equal(supplyGateAbove(tower, "di"), "mdcc");
  assert.equal(supplyGateAbove(tower, "ordered"), null);

  assert.equal(supplyWaitingQty(cement, "inspection"), 0);
  assert.equal(supplyWaitingQty(cement, "di"), 50);
  assert.equal(supplyWaitingQty(tower, "mc"), 40);
  assert.equal(supplyWaitingQty(tower, "inspection"), 10);
  assert.equal(supplyWaitingQty(tower, "di"), 0, "nothing has been cleared to dispatch");
});

test("nothing waits at a gate its line never passes", () => {
  const stuck = Object.fromEntries(buildSupplyBottlenecks(lines, TODAY).map((entry) => [entry.gate, entry]));
  assert.equal(stuck.inspection.stuckLineCount, 1, "the tower's 10 MT, not the cement");
  assert.equal(stuck.inspection.stuckValue, 10_000);
  assert.equal(stuck.di.stuckLineCount, 1);
  assert.equal(stuck.di.stuckValue, 500);
  assert.equal(stuck.di.oldestDays, 74, "since the cement was cleared to be made");

  const funnel = Object.fromEntries(buildSupplyFunnel(lines).map((stage) => [stage.gate, stage]));
  for (const gate of ["mc", "inspection", "mdcc", "di", "grn", "mvac"]) {
    assert.equal(funnel[gate].leakedValue, stuck[gate].stuckValue, `both reports agree at ${gate}`);
  }
});

test("a line nobody has raised a clearance for has waited since its order", () => {
  const [mc] = buildSupplyBottlenecks(buildSupplyChainLines({ ...records, mc: { headers: [], items: [] } }), TODAY);
  assert.equal(mc.gate, "mc");
  assert.equal(mc.stuckLineCount, 2);
  assert.equal(mc.oldestDays, 83);
});

test("an exception that needs a register nobody could read is not claimed", () => {
  const exceptions = buildSupplyExceptions(lines, { today: TODAY });
  const ids = (unread) => trustedSupplyExceptions(exceptions, new Set(unread)).map((entry) => entry.id);
  assert.ok(ids([]).includes("po-overdue"));
  assert.ok(!ids(["grn"]).includes("po-overdue"), "without the GRNs every late order looks undelivered");
  assert.ok(ids(["grn"]).includes("stalled-mdcc"));

  const accepted = buildSupplyExceptions([{ ...tower, acceptedQtyByGate: { mvac: 5 } }], { today: TODAY });
  const kept = (unread) => trustedSupplyExceptions(accepted, new Set(unread)).some((entry) => entry.id === "mvac-accepted");
  assert.equal(kept([]), true);
  assert.equal(kept(["mdcc"]), false, "an observation may be open on what was not read");
});

test("an order without a vendor is not counted as one", () => {
  const unnamed = buildSupplyChainLines({
    purchaseOrders: [order({ id: "po2", vendorId: "", vendorName: "" })],
    boqItems,
  });
  assert.equal(buildSupplyVendorScores(unnamed, TODAY)[0].vendorName, "No vendor named");
  assert.equal(buildSupplyHeadline(unnamed).vendorCount, 0);
  assert.equal(buildSupplyHeadline([...lines, ...unnamed]).vendorCount, 1);
});

test("what could not be read is named once, not again for what is counted on it", () => {
  const names = (...figures) => unreadRegisterNames(new Set(figures));
  assert.equal(names("mvac"), "The MVACs");
  assert.equal(names("mvac", "indent"), "The indents and the MVACs");
  assert.equal(names("boq", "indent"), "The BOQ");
  assert.equal(names("boq", "indent", "grn", "mc"), "The BOQ, the manufacturing clearances and the GRNs");
  assert.equal(names("ordered", "mc", "inspection", "mdcc", "di", "grn", "mvac"), "The purchase orders");
  assert.equal(names(), "");
});
