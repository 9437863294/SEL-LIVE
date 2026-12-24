import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PO_SUPPLY_STAGES,
  furthestStage,
  hasSupplyStarted,
  poLineProgress,
  poStageTotals,
} from "../src/lib/project-management-po-progress.ts";

const NONE = { balances: {}, register: {} };
const NO_DIRECT = new Set();

const order = (items) => ({ id: "po1", items });
const line = (over = {}) => ({
  poLineId: "a",
  description: "Tower structure",
  unit: "MT",
  qty: 100,
  rate: 10,
  amount: 1000,
  ...over,
});
const balance = (poLineId, fields, poId = "po1") => ({ poId, poLineId, ...fields });
const totalOf = (totals, key) => totals.find((total) => total.key === key);

test("a line's quantities come from its own balances", () => {
  const [progress] = poLineProgress(
    order([line()]),
    {
      balances: {
        mc: [balance("a", { approvedQty: 60, reservedQty: 20 })],
        inspection: [balance("a", { acceptedQty: 40, offeredPendingQty: 5 })],
        grn: [balance("a", { acceptedQty: 25, inFlightQty: 0 })],
      },
      register: {},
    },
    NO_DIRECT,
  );
  assert.equal(progress.stages.mc.passedQty, 60);
  assert.equal(progress.stages.mc.waitingQty, 20);
  assert.equal(progress.stages.mc.isFull, false);
  assert.equal(progress.stages.inspection.passedQty, 40);
  assert.equal(progress.stages.inspection.waitingQty, 5);
  assert.equal(progress.stages.grn.share, 0.25);
  assert.equal(progress.stages.mvac.passedQty, 0);
  assert.equal(progress.next, "mc");
});

test("the balance of another order, or of another line of this one, is not counted", () => {
  const lines = poLineProgress(
    order([line(), line({ poLineId: "b" })]),
    {
      balances: {
        mc: [balance("a", { approvedQty: 100 }), balance("b", { approvedQty: 30 }, "po2")],
      },
      register: {},
    },
    NO_DIRECT,
  );
  assert.equal(lines[0].stages.mc.isFull, true);
  assert.equal(lines[1].stages.mc.passedQty, 0);
});

test("a line from before line ids is found by its position", () => {
  const [, second] = poLineProgress(
    order([line({ poLineId: undefined }), line({ poLineId: undefined, qty: 10 })]),
    { balances: { mc: [balance("idx_1", { approvedQty: 10 })] }, register: {} },
    NO_DIRECT,
  );
  assert.equal(second.lineId, "idx_1");
  assert.equal(second.stages.mc.isFull, true);
  assert.equal(second.next, "inspection");
});

test("cancelled quantity is not awaited, and a line cancelled in full is left out", () => {
  const lines = poLineProgress(
    order([line({ cancelledQty: 40 }), line({ poLineId: "b", cancelledQty: 100 })]),
    { balances: { mc: [balance("a", { approvedQty: 60 })] }, register: {} },
    NO_DIRECT,
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0].orderedQty, 60);
  assert.equal(lines[0].stages.mc.isFull, true);
});

test("an item that needs no inspection skips Inspection and MDCC", () => {
  const [progress] = poLineProgress(
    order([line({ boqItemId: "boq1" })]),
    { balances: { mc: [balance("a", { approvedQty: 100 })] }, register: {} },
    new Set(["boq1"]),
  );
  assert.equal(progress.stages.inspection.isNeeded, false);
  assert.equal(progress.stages.mdcc.isNeeded, false);
  assert.equal(progress.next, "di");
  const totals = poStageTotals([progress]);
  assert.equal(totalOf(totals, "inspection").lineCount, 0);
  assert.equal(totalOf(totals, "di").lineCount, 1);
});

test("a status typed on an old register stands for the whole line", () => {
  const records = {
    balances: {},
    register: {
      mc: new Map([["boq1", { status: "Cleared", poId: "po1" }]]),
      inspection: new Map([["boq1", { status: "Requested", poId: "po1" }]]),
      grn: new Map([["boq1", { status: "Not Received", poId: "po1" }]]),
    },
  };
  const [progress] = poLineProgress(order([line({ boqItemId: "boq1" })]), records, NO_DIRECT);
  assert.equal(progress.stages.mc.recorded, "Cleared");
  assert.equal(progress.stages.mc.isFull, true);
  assert.equal(progress.stages.inspection.recorded, "Requested");
  assert.equal(progress.stages.inspection.isFull, false);
  assert.equal(progress.stages.grn.recorded, "");
  assert.equal(progress.next, "inspection");
});

test("an old record of another order, or one the supply screens keep, says nothing here", () => {
  const register = (record) => ({ balances: {}, register: { mc: new Map([["boq1", record]]) } });
  const read = (record) =>
    poLineProgress(order([line({ boqItemId: "boq1" })]), register(record), NO_DIRECT)[0].stages.mc;
  assert.equal(read({ status: "Cleared", poId: "po2" }).recorded, "");
  // "Cleared" from the first lot on: taking it for the whole line would claim quantity nobody cleared.
  assert.equal(read({ status: "Cleared", poId: "po1", source: "mcDocument" }).isFull, false);
});

test("a balance wins over an old record", () => {
  const [progress] = poLineProgress(
    order([line({ boqItemId: "boq1" })]),
    {
      balances: { mc: [balance("a", { approvedQty: 10 })] },
      register: { mc: new Map([["boq1", { status: "Cleared", poId: "po1" }]]) },
    },
    NO_DIRECT,
  );
  assert.equal(progress.stages.mc.passedQty, 10);
  assert.equal(progress.stages.mc.recorded, "");
});

test("a stage's percentage is by value, and never rounds into a wrong 0 or 100", () => {
  const items = [line({ amount: 9_990 }), line({ poLineId: "b", amount: 10 })];
  const totals = (mc) =>
    totalOf(poStageTotals(poLineProgress(order(items), { balances: { mc }, register: {} }, NO_DIRECT)), "mc");

  assert.equal(totals([]).percent, 0);
  assert.equal(totals([balance("b", { approvedQty: 1 })]).percent, 1);
  const almost = totals([balance("a", { approvedQty: 100 })]);
  assert.equal(almost.percent, 99);
  assert.equal(almost.fullCount, 1);
  assert.equal(almost.lineCount, 2);
  assert.equal(totals([balance("a", { approvedQty: 100 }), balance("b", { approvedQty: 100 })]).percent, 100);
  assert.equal(totals([balance("a", { approvedQty: 50 }), balance("b", { approvedQty: 50 })]).percent, 50);
});

test("an order without values counts its lines alike", () => {
  const items = [line({ amount: 0 }), line({ poLineId: "b", amount: 0 })];
  const lines = poLineProgress(
    order(items),
    { balances: { mc: [balance("a", { approvedQty: 100 })] }, register: {} },
    NO_DIRECT,
  );
  assert.equal(totalOf(poStageTotals(lines), "mc").percent, 50);
});

test("whether supply has started, and how far it has got", () => {
  const lines = (balances) => poLineProgress(order([line()]), { balances, register: {} }, NO_DIRECT);
  assert.equal(hasSupplyStarted(lines({})), false);
  assert.equal(furthestStage(lines({})), null);
  const waiting = lines({ mc: [balance("a", { approvedQty: 0, reservedQty: 5 })] });
  assert.equal(hasSupplyStarted(waiting), true);
  assert.equal(furthestStage(waiting), null);
  const dispatched = lines({ mc: [balance("a", { approvedQty: 50 })], di: [balance("a", { acceptedQty: 5 })] });
  assert.equal(furthestStage(dispatched).key, "di");
  assert.deepEqual(poLineProgress(order([]), NONE, NO_DIRECT), []);
  assert.deepEqual(poLineProgress({ id: "po1" }, NONE, NO_DIRECT), []);
});

test("the stages are in the order material goes through them", () => {
  assert.deepEqual(
    PO_SUPPLY_STAGES.map((stage) => stage.key),
    ["mc", "inspection", "mdcc", "di", "grn", "mvac"],
  );
});
