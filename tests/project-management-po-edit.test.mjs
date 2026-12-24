// Changing a stored draft order: its lines in the form, their limits, and what is stored again.

import assert from "node:assert/strict";
import test from "node:test";
import {
  editedPoItems,
  linesOfPo,
  poLineChanges,
  poRfqMoves,
} from "../src/lib/project-management-po-edit.ts";
import {
  checkPoLines,
  firstPoLineError,
  headerOfPo,
  lineFromBoq,
  lineFromIndent,
  lineFromRfq,
  linesOverIndent,
  manualLine,
  orderedFromIndents,
  storedPoHeader,
} from "../src/lib/project-management-po-form.ts";
import { ownRfqOffers, poIndentOffers } from "../src/lib/project-management-po-sources.ts";

const RFQ = {
  id: "R1",
  rfqNumber: "RFQ-1",
  status: "Partially Awarded",
  items: [
    { rfqItemId: "i1", description: "Tower", unit: "MT", qty: 100, boqItemId: "B1", boqSlNo: "1.1", awardedVendorId: "v1", awardedRate: 500, awardedAmount: 50000, poId: "PO1" },
    { rfqItemId: "i2", description: "Stub", unit: "Nos", qty: 40, boqItemId: "B2", boqSlNo: "1.2", awardedVendorId: "v1", awardedRate: 20, awardedAmount: 600, poId: "PO1" },
    { rfqItemId: "i3", description: "Bolt", unit: "Nos", qty: 10, boqItemId: "B3", boqSlNo: "1.3" },
  ],
  quotes: [
    { vendorId: "v1", status: "Received", validityDate: "2027-01-31", items: [{ rfqItemId: "i1", rate: 510 }, { rfqItemId: "i2", rate: 22 }, { rfqItemId: "i3", rate: 5 }] },
  ],
};
const INDENTS = [
  {
    id: "N1",
    indentNumber: "IND-1",
    items: [
      { lineId: "ln1", boqItemId: "B4", boqSlNo: "2.1", description: "Conductor", unit: "KM", requestedQty: 50 },
      { lineId: "ln2", boqItemId: "B4", boqSlNo: "2.1", description: "Conductor", unit: "KM", requestedQty: 8 },
      { lineId: "ln3", nonBoq: true, description: "Marking paint", unit: "L", requestedQty: 12 },
    ],
  },
];

const PO = {
  id: "PO1",
  poNumber: "PO-1",
  status: "Draft",
  vendorId: "v1",
  vendorName: "Apex",
  poDate: "2026-12-20",
  warrantyMonths: 18,
  ldRatePct: null,
  totalAmount: 0,
  sourceRfqIds: ["R1"],
  sourceRfqNumbers: ["RFQ-1"],
  items: [
    { poLineId: "a", description: "Tower", unit: "MT", qty: 100, rate: 500, amount: 50000, boqItemId: "B1", boqQty: 900, rfqItemId: "i1", sourceRfqId: "R1", sourceRfqNumber: "RFQ-1", indentQty: 100 },
    // Ordered as 30 of the 40 the RFQ asked for.
    { poLineId: "b", description: "Stub", unit: "Nos", qty: 30, rate: 20, amount: 600, boqItemId: "B2", rfqItemId: "i2", sourceRfqId: "R1", sourceRfqNumber: "RFQ-1", indentQty: 40 },
    { poLineId: "c", description: "Conductor", unit: "KM", qty: 20, rate: 3, amount: 60, boqItemId: "B4", sourceIndentId: "N1", sourceIndentNumber: "IND-1", indentQty: 50 },
    { poLineId: "d", description: "Hardware", unit: "Set", qty: 4, rate: 0, amount: 0, boqItemId: "B5" },
    { poLineId: "e", description: "Crane hire", unit: "Day", qty: 2, rate: 1000.005, amount: 2000.01 },
  ],
};
const lines = () => linesOfPo(PO, { rfqs: [RFQ], indents: INDENTS });
const boqQty = new Map([["B1", 900]]);
const typed = (id, patch) => lines().map((line) => (line.poLineId === id ? { ...line, ...patch } : line));

test("a stored line comes back under the id its item has in the lists", () => {
  const [tower, stub, conductor, hardware, crane] = lines();
  assert.equal(tower.id, lineFromRfq(RFQ, RFQ.items[0], 510).id);
  assert.equal(conductor.id, lineFromIndent(INDENTS[0], "ln1", INDENTS[0].items[0]).id);
  assert.equal(hardware.id, lineFromBoq({ id: "B5" }).id);
  assert.equal(crane.source, "manual");
  assert.deepEqual([tower.source, tower.sourceNumber, tower.askedQty, tower.quotedRate, tower.boqSlNo], ["rfq", "RFQ-1", 100, 510, "1.1"]);
  assert.deepEqual([conductor.source, conductor.sourceNumber, conductor.askedQty, conductor.qty], ["indent", "IND-1", 50, "20"]);
  assert.deepEqual([hardware.qty, hardware.rate], ["4", ""]);
  assert.equal(stub.poLineId, "b");
});

test("two lines for one item keep apart, and take an indent's two lots in turn", () => {
  const twice = {
    ...PO,
    items: [
      { ...PO.items[2], poLineId: "x" },
      { ...PO.items[2], poLineId: "y", qty: 8 },
      { ...PO.items[2], poLineId: "z" },
      { ...PO.items[3], poLineId: "p" },
      { ...PO.items[3], poLineId: "q" },
    ],
  };
  const ids = linesOfPo(twice, { rfqs: [], indents: INDENTS }).map((line) => line.id);
  assert.deepEqual(ids, ["indent:N1:ln1", "indent:N1:ln2", "indent:N1:ln1#z", "boq:B5", "boq:B5#q"]);
  // The list an item is added from knows both lots by these ids.
  assert.deepEqual(poIndentOffers(INDENTS, new Map(), new Map()).slice(0, 2).map((entry) => entry.id), ids.slice(0, 2));
});

test("an order whose RFQ or indent is gone still opens, held to what it has", () => {
  const [tower, , conductor] = linesOfPo(PO, { rfqs: [], indents: [] });
  assert.deepEqual([tower.maxQty, tower.maxRate, tower.askedQty], [100, 500, 100]);
  assert.deepEqual([conductor.id, conductor.askedQty], ["indent:N1:B4", 50]);
});

test("a line from an RFQ goes down to anything and up to its award, never above it", () => {
  const [tower, stub] = lines();
  assert.deepEqual([tower.maxQty, tower.maxRate], [100, 500]);
  // Awarded ₹600 at ₹20: 30 of the 40 were ordered.
  assert.deepEqual([stub.maxQty, stub.maxRate], [30, 20]);

  const context = { boqQty: new Map(), orderedQty: new Map(), fromIndents: new Map(), openRfqLines: new Set([tower.id, stub.id]) };
  const errorsOf = (patch) => checkPoLines(typed("a", patch), context).get(tower.id).errors;
  assert.deepEqual(errorsOf({ qty: "60", rate: "450" }), {});
  assert.match(errorsOf({ qty: "100.5" }).qty, /^RFQ-1 awarded 100 MT\. Enter that quantity or less\.$/);
  assert.match(errorsOf({ rate: "500.01" }).rate, /₹500\.00/);
  // A reduced line can be put back: the award did not change.
  const reduced = linesOfPo({ ...PO, items: [{ ...PO.items[0], qty: 60, amount: 30000 }] }, { rfqs: [RFQ], indents: [] });
  assert.equal(reduced[0].maxQty, 100);
});

test("an item awarded without a rate can be given the one that was quoted, or any when none was", () => {
  const unpriced = { ...RFQ, items: [{ ...RFQ.items[0], awardedRate: 0, awardedAmount: 0 }] };
  const po = { ...PO, items: [{ ...PO.items[0], rate: 0, amount: 0 }] };
  const [quoted] = linesOfPo(po, { rfqs: [unpriced], indents: [] });
  assert.deepEqual([quoted.maxQty, quoted.maxRate], [100, 510]);
  const [open] = linesOfPo(po, { rfqs: [{ ...unpriced, quotes: [] }], indents: [] });
  assert.equal("maxRate" in open, false);
});

test("a line from an indent takes what is left of it, plus what the order held", () => {
  const held = orderedFromIndents([PO]);
  const other = (qty) => orderedFromIndents([{ status: "Issued", items: [{ ...PO.items[2], qty }] }]);
  const over = (qty, others) => linesOverIndent(typed("c", { qty }), others, held).get("indent:N1:ln1");
  // Asked 50, 25 elsewhere: 25 are left for this order.
  assert.equal(over("25", other(25)), undefined);
  assert.equal(over("25.001", other(25)), 25);
  // Others have taken too much already: this one keeps its 20, and gets no more.
  assert.equal(over("20", other(45)), undefined);
  assert.equal(over("21", other(45)), 20);

  const context = { boqQty: new Map(), orderedQty: new Map(), fromIndents: other(45), openRfqLines: new Set(["rfq:R1:i1", "rfq:R1:i2"]) };
  const changed = typed("c", { qty: "21" });
  assert.deepEqual(firstPoLineError(changed, checkPoLines(changed, { ...context, heldFromIndents: held })), { lineId: "indent:N1:ln1", field: "qty" });
  // On a new order the same is a warning only.
  const [check] = [checkPoLines(changed, context).get("indent:N1:ln1")];
  assert.deepEqual(check.errors, {});
  assert.match(check.notes[0].text, /more than the indent asks for/);
});

test("two lots of one indent line share what is left of it", () => {
  const second = { ...lineFromIndent(INDENTS[0], "ln3", INDENTS[0].items[2]), qty: "8" };
  const both = [second, { ...second, id: "again", qty: "5" }];
  assert.deepEqual([...linesOverIndent(both, new Map(), new Map()).values()], [12, 12]);
  assert.equal(linesOverIndent([second], new Map(), new Map()).size, 0);
});

test("lines that stayed keep their id and everything else that was stored", () => {
  const items = editedPoItems(PO, [...typed("a", { qty: "80" }), { ...manualLine("new"), description: " Rope ", unit: "m", qty: "5", rate: "2" }, manualLine("blank")], boqQty);
  assert.deepEqual(items.slice(0, 5).map((item) => item.poLineId), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(items[0], { ...PO.items[0], qty: 80, amount: 40000 });
  assert.deepEqual(items.slice(1, 5), PO.items.slice(1, 5));
  assert.equal(items.length, 6);
  assert.match(items[5].poLineId, /^pol_/);
  assert.deepEqual([items[5].description, items[5].amount], ["Rope", 10]);
});

test("a line of the first award orders says which RFQ it is from once it is stored again", () => {
  const { sourceRfqId, sourceRfqNumber, ...old } = PO.items[0];
  const po = { ...PO, items: [old] };
  const [item] = editedPoItems(po, linesOfPo(po, { rfqs: [RFQ], indents: [] }), boqQty);
  assert.deepEqual([item.sourceRfqId, item.sourceRfqNumber], [sourceRfqId, sourceRfqNumber]);
});

test("only items that were taken off or added change their RFQ", () => {
  const vendor = { id: "v1", vendorName: "Apex" };
  const [tower, ...rest] = typed("a", { qty: "80" });
  const bolt = lineFromRfq(RFQ, RFQ.items[2], 5);
  const items = editedPoItems(PO, [tower, ...rest.slice(1), bolt], boqQty);
  const [move, ...others] = poRfqMoves(PO, items, vendor);
  assert.equal(others.length, 0);
  assert.deepEqual([...move.released], ["i2"]);
  assert.deepEqual(move.awards.map((award) => [award.rfqItemId, award.awardedRate, award.awardedAmount, award.awardedVendorId]), [["i3", 5, 50, "v1"]]);
  assert.deepEqual(poRfqMoves(PO, editedPoItems(PO, lines(), boqQty), vendor), []);
});

test("a line that was taken off can be put back as it was", () => {
  const offers = ownRfqOffers(lines(), [RFQ], "v1", boqQty);
  assert.deepEqual(offers.map((entry) => [entry.id, entry.line.poLineId, entry.validUntil, entry.boqQty]), [
    ["rfq:R1:i1", "a", "2027-01-31", 900],
    ["rfq:R1:i2", "b", "2027-01-31", null],
  ]);
});

test("the history names each line that changed, was added or was taken off", () => {
  const [tower, , ...rest] = typed("a", { qty: "80" });
  const after = editedPoItems(PO, [tower, ...rest, { ...manualLine("new"), description: "Rope", unit: "m", qty: "5", rate: "2" }], boqQty);
  assert.deepEqual(poLineChanges(PO.items, after), {
    "Item 1, Tower": { from: "100 MT at ₹500.00", to: "80 MT at ₹500.00" },
    "Item 5, Rope (added)": { from: null, to: "5 m at ₹2.00" },
    "Item 2, Stub (taken off)": { from: "30 Nos at ₹20.00", to: null },
  });
  assert.deepEqual(poLineChanges(PO.items, PO.items), {});
});

test("a stored header goes into the form and back without a change", () => {
  const header = headerOfPo(PO);
  assert.deepEqual([header.warrantyMonths, header.ldRatePct, header.terms], ["18", "", ""]);
  const { terms, warrantyMonths, ldRatePct, poDate } = storedPoHeader(header);
  assert.deepEqual([terms, warrantyMonths, ldRatePct, poDate], ["", 18, null, "2026-12-20"]);
});
