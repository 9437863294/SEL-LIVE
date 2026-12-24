import assert from "node:assert/strict";
import { test } from "node:test";
import { poLineProgress } from "../src/lib/project-management-po-progress.ts";
import { isSameRevision } from "../src/lib/project-management-po-record.ts";
import {
  isLineUnderWay,
  releaseRfqItems,
  rfqLinesOf,
  rfqPartsOf,
} from "../src/lib/project-management-po-release.ts";
import { isSameIssueStand, poIssueStatusText } from "../src/lib/project-management-po-workflow.ts";

const line = (over = {}) => ({
  poLineId: "l1",
  description: "Conductor",
  unit: "KM",
  qty: 10,
  rate: 100,
  amount: 1000,
  rfqItemId: "i1",
  sourceRfqId: "r1",
  sourceRfqNumber: "RFQ-1",
  boqItemId: "boq1",
  ...over,
});

const rfqItem = (over = {}) => ({
  rfqItemId: "i1",
  sourceIndentId: "ind1",
  sourceIndentNumber: "IND-1",
  boqItemId: "boq1",
  boqSlNo: "1.1",
  description: "Conductor",
  unit: "KM",
  qty: 10,
  awardedVendorId: "v1",
  awardedVendorName: "Vendor",
  awardedRate: 100,
  awardedAmount: 1000,
  poId: "po1",
  ...over,
});

test("only lines from an RFQ have an item to give back", () => {
  const po = {
    items: [
      line(),
      line({ poLineId: "l2", rfqItemId: undefined, sourceRfqId: undefined }),
      line({ poLineId: "l3", rfqItemId: "i3", description: " " }),
    ],
  };
  assert.deepEqual(rfqLinesOf(po), [
    { lineId: "l1", rfqId: "r1", rfqItemId: "i1", description: "Conductor" },
    { lineId: "l3", rfqId: "r1", rfqItemId: "i3", description: "Item without a description" },
  ]);
  assert.deepEqual(rfqLinesOf({}), []);
});

test("a line that does not name its RFQ goes by the order, when that names only one", () => {
  const items = [line({ poLineId: undefined, sourceRfqId: undefined })];
  assert.deepEqual(
    rfqLinesOf({ items, sourceRfqIds: ["r9"] }).map(({ lineId, rfqId }) => [lineId, rfqId]),
    [["idx_0", "r9"]],
  );
  assert.deepEqual(rfqLinesOf({ items, sourceRfqIds: ["r8", "r9"] }), []);
});

test("an RFQ's items are free again with everything about their award cleared", () => {
  const rfq = {
    status: "Awarded",
    items: [rfqItem(), rfqItem({ rfqItemId: "i2" }), rfqItem({ rfqItemId: "i3", poId: "po2" })],
  };
  const { items, status, freed } = releaseRfqItems(rfq, "po1", () => false);
  assert.deepEqual(freed, ["i1", "i2"]);
  assert.equal(status, "Partially Awarded");
  for (const field of ["awardedVendorId", "awardedVendorName", "awardedRate", "awardedAmount", "poId"]) {
    assert.equal(field in items[0], false, field);
  }
  assert.equal(items[0].qty, 10);
  // Another order's item is not touched, and neither is what was read.
  assert.deepEqual(items[2], rfq.items[2]);
  assert.equal(rfq.items[0].poId, "po1");
});

test("the RFQ goes back to sent when nothing on it is awarded any more, and an ended one stays ended", () => {
  const only = (status) => releaseRfqItems({ status, items: [rfqItem()] }, "po1", () => false).status;
  assert.equal(only("Awarded"), "Sent");
  assert.equal(only("Partially Awarded"), "Sent");
  assert.equal(only("Closed"), "Closed");
  assert.equal(only("Cancelled"), "Cancelled");
});

test("items that stay with the order keep their award", () => {
  const rfq = { status: "Awarded", items: [rfqItem(), rfqItem({ rfqItemId: "i2" })] };
  const { items, status, freed } = releaseRfqItems(rfq, "po1", (id) => id === "i2");
  assert.deepEqual(freed, ["i1"]);
  assert.equal(items[1].poId, "po1");
  assert.equal(status, "Partially Awarded");
  assert.deepEqual(releaseRfqItems(rfq, "po9", () => false).freed, []);
  assert.deepEqual(releaseRfqItems({ status: "Sent" }, "po1", () => false), { items: [], status: "Sent", freed: [] });
});

test("work on a line has begun once a quantity passed a stage or waits at one", () => {
  const po = { id: "po1", items: [line()] };
  const at = (records) => isLineUnderWay(poLineProgress(po, { balances: {}, register: {}, ...records }, new Set())[0]);
  assert.equal(at({}), false);
  assert.equal(at({ balances: { mc: [{ poId: "po1", poLineId: "l1", approvedQty: 0, reservedQty: 0 }] } }), false);
  assert.equal(at({ balances: { mc: [{ poId: "po1", poLineId: "l1", approvedQty: 1 }] } }), true);
  // A clearance can still be approved after the order is cancelled.
  assert.equal(at({ balances: { mc: [{ poId: "po1", poLineId: "l1", reservedQty: 1 }] } }), true);
  assert.equal(at({ balances: { grn: [{ poId: "po1", poLineId: "l1", acceptedQty: 1 }] } }), true);
  assert.equal(at({ balances: { mc: [{ poId: "po2", poLineId: "l1", approvedQty: 1 }] } }), false);
  // An old register's status counts when it means the item passed.
  assert.equal(at({ register: { mc: new Map([["boq1", { status: "Cleared" }]]) } }), true);
  assert.equal(at({ register: { mc: new Map([["boq1", { status: "Requested" }]]) } }), false);
});

test("what each RFQ gets back is listed by its lines", () => {
  const po = {
    items: [
      line(),
      line({ poLineId: "l2", rfqItemId: "i2", description: "Insulator" }),
      line({ poLineId: "l3", rfqItemId: "j1", sourceRfqId: "r2", sourceRfqNumber: "RFQ-2", description: "Clamp" }),
      line({ poLineId: "l4", rfqItemId: undefined, sourceRfqId: undefined, sourceRfqNumber: undefined }),
    ],
  };
  assert.deepEqual(rfqPartsOf(po, new Set(["l2"])), [
    { rfqId: "r1", rfqNumber: "RFQ-1", freed: ["Conductor"], kept: ["Insulator"] },
    { rfqId: "r2", rfqNumber: "RFQ-2", freed: ["Clamp"], kept: [] },
  ]);
  assert.deepEqual(rfqPartsOf({ items: [] }, new Set()), []);
});

test("an order is the same one until its last change moves", () => {
  const at = (seconds, nanoseconds) => ({ updatedAt: { seconds, nanoseconds } });
  assert.equal(isSameRevision(at(5, 10), at(5, 10)), true);
  assert.equal(isSameRevision(at(5, 10), at(5, 11)), false);
  assert.equal(isSameRevision(at(5, 10), at(6, 10)), false);
  // Orders from before it was kept.
  assert.equal(isSameRevision({}, {}), true);
  assert.equal(isSameRevision({}, at(5, 10)), false);
});

test("a request sent again is not the one a reviewer had on screen", () => {
  const seen = { status: "Pending", currentStepIndex: 0, actionLogs: [] };
  assert.equal(isSameIssueStand(seen, { ...seen }), true);
  assert.equal(isSameIssueStand({ ...seen, actionLogs: undefined }, seen), true);
  assert.equal(isSameIssueStand(seen, { ...seen, currentStepIndex: 1 }), false);
  assert.equal(isSameIssueStand(seen, { ...seen, status: "Needs Correction" }), false);
  // Sent back, corrected and sent again: Pending at the first stage as before.
  assert.equal(isSameIssueStand(seen, { ...seen, actionLogs: [{}, {}] }), false);
});

test("a request that ended with its order is closed, not refused", () => {
  assert.equal(poIssueStatusText({ status: "Rejected" }), "Rejected");
  assert.equal(poIssueStatusText({ status: "Rejected", closedWithOrder: "cancelled" }), "Closed");
});
