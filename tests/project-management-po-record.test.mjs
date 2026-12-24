import assert from "node:assert/strict";
import { test } from "node:test";
import { poLineProgress } from "../src/lib/project-management-po-progress.ts";
import {
  canEditPo,
  committedByBoqItem,
  lastIssueAction,
  poBoqFacts,
  poBoqItemIds,
  poBudget,
  poCommitmentExceptions,
  poIssueExceptions,
  poIssueRequests,
  poIssueStanding,
  poSources,
  poSupplyExportRows,
  signedCopyPath,
  signedCopyProblem,
} from "../src/lib/project-management-po-record.ts";

const item = (over = {}) => ({ description: "Conductor", unit: "KM", qty: 10, rate: 100, amount: 1000, ...over });
const request = (over = {}) => ({
  id: "r1",
  poId: "po1",
  status: "Pending",
  createdAt: { seconds: 100 },
  actionLogs: [],
  ...over,
});

test("a BOQ row is read by its sheet headings, text figures included", () => {
  assert.deepEqual(
    poBoqFacts({ "BOQ SL No": 12, QTY: "1,250", "Budget Price": "10.5", MDL: " Yes ", "Inspection Required": "No" }),
    { slNo: "12", qty: 1250, budgetPrice: 10.5, needsDrawing: true, needsInspection: false },
  );
  // A blank flag means the item is inspected.
  assert.equal(poBoqFacts({}).needsInspection, true);
  assert.equal(poBoqFacts({}).needsDrawing, false);
});

test("each BOQ item is asked for once", () => {
  assert.deepEqual(
    poBoqItemIds({ items: [item({ boqItemId: "a" }), item(), item({ boqItemId: "a" }), item({ boqItemId: "b" })] }),
    ["a", "b"],
  );
  assert.deepEqual(poBoqItemIds({}), []);
});

test("the RFQs and indents behind an order, each once", () => {
  const line = (rfqId, rfq, indent) => item({ sourceRfqId: rfqId, sourceRfqNumber: rfq, sourceIndentNumber: indent });
  assert.deepEqual(
    poSources({ items: [line("r1", "RFQ-1", "IND-1"), line("r1", "RFQ-1", "IND-1"), line("r2", "RFQ-2"), item()] }),
    { rfqs: [{ id: "r1", number: "RFQ-1" }, { id: "r2", number: "RFQ-2" }], indents: ["IND-1"] },
  );
  // Raised by awarding an RFQ: named on the order, not on its lines.
  assert.deepEqual(poSources({ items: [item()], sourceRfqIds: ["r3"], sourceRfqNumbers: ["RFQ-3"] }).rfqs, [
    { id: "r3", number: "RFQ-3" },
  ]);
  assert.deepEqual(poSources({}), { rfqs: [], indents: [] });
});

test("only lines with a budget price are set against the budget", () => {
  const boq = new Map([
    ["a", poBoqFacts({ "Budget Price": 90 })],
    ["b", poBoqFacts({})],
  ]);
  assert.deepEqual(
    poBudget({ items: [item({ boqItemId: "a" }), item({ boqItemId: "b" }), item(), item({ boqItemId: "gone" })] }, boq),
    { value: 900, difference: 100, missing: 3 },
  );
  // 3 at 0.1 is 0.30000000000000004: on budget, not over it.
  const small = new Map([["a", poBoqFacts({ "Budget Price": 0.1 })]]);
  assert.equal(poBudget({ items: [item({ boqItemId: "a", qty: 3, amount: 0.3 })] }, small).difference, 0);
  assert.deepEqual(poBudget({}, boq), { value: 0, difference: 0, missing: 0 });
});

test("issued and received orders commit, a draft only on its own page, a cancelled one never", () => {
  const orders = [
    { id: "d1", status: "Draft", items: [item({ boqItemId: "a", amount: 400 })] },
    { id: "d2", status: "Draft", items: [item({ boqItemId: "a", amount: 30 })] },
    { id: "i1", status: "Issued", items: [item({ boqItemId: "a", amount: 700 }), item({ amount: 50 })] },
    { id: "r1", status: "Received", items: [item({ boqItemId: "a", amount: 5 })] },
    { id: "c1", status: "Cancelled", items: [item({ boqItemId: "a", amount: 9_000 })] },
  ];
  assert.deepEqual([...committedByBoqItem(orders, "d1")], [["a", 1105]]);
  assert.deepEqual([...committedByBoqItem(orders, "i1")], [["a", 705]]);
  assert.deepEqual([...committedByBoqItem(orders, "c1")], [["a", 705]]);
});

test("a commitment is an exception only beyond the tolerance, and once for each BOQ item", () => {
  const boq = new Map([
    ["a", poBoqFacts({ "BOQ SL No": "1.1", QTY: 10, "Budget Price": 100 })],
    ["b", poBoqFacts({ QTY: 10 })],
  ]);
  const po = { items: [item({ boqItemId: "a" }), item({ boqItemId: "a" }), item({ boqItemId: "b" }), item()] };
  const at = (value) => poCommitmentExceptions(po, boq, new Map([["a", value], ["b", 5_000]]), 5);
  assert.deepEqual(at(1050), []);
  const [exception, ...rest] = at(1051);
  assert.equal(rest.length, 0);
  assert.deepEqual(exception, {
    boqItemId: "a",
    boqSlNo: "1.1",
    description: "Conductor",
    boqValue: 1000,
    committedValue: 1051,
  });
});

test("the exceptions keep the wording approvers have always read", () => {
  const exceptions = poIssueExceptions(
    [{ key: "warrantyMonths", label: "Warranty", clientValue: "24 months", poValue: "Not set", status: "gap" }],
    [{ boqItemId: "a", boqSlNo: "1.1", description: "Conductor", boqValue: 1000, committedValue: 2000 }],
  );
  assert.deepEqual(exceptions[0], { kind: "flow-down", label: "Warranty" });
  assert.equal(exceptions[1].label, "1.1 — Conductor");
  assert.match(exceptions[1].detail, /^Committed ₹2,000 against a BOQ value of ₹1,000$/);
});

test("where the approval of a draft stands", () => {
  const draft = { id: "po1", status: "Draft" };
  assert.equal(poIssueStanding(draft, []).kind, "none");
  assert.equal(poIssueStanding(draft, [request()]).kind, "waiting");
  assert.equal(poIssueStanding(draft, [request({ status: "In Progress" })]).kind, "waiting");
  assert.equal(poIssueStanding(draft, [request({ status: "Needs Correction" })]).kind, "correction");
  assert.equal(poIssueStanding(draft, [request({ poId: "po2" })]).kind, "none");

  const rejected = request({ status: "Rejected" });
  assert.equal(poIssueStanding(draft, [rejected]).kind, "rejected");
  // Sent again after it was rejected: the new request is what counts.
  assert.equal(poIssueStanding(draft, [rejected, request({ id: "r2", createdAt: { seconds: 200 } })]).kind, "waiting");
  assert.equal(poIssueStanding({ id: "po1", status: "Issued" }, [request()]).kind, "none");
});

test("a draft can be changed unless a reviewer has it", () => {
  const draft = { id: "po1", status: "Draft" };
  const can = (po, requests) => canEditPo(poIssueStanding(po, requests), po);
  assert.equal(can(draft, []), true);
  assert.equal(can(draft, [request()]), false);
  assert.equal(can(draft, [request({ status: "Needs Correction" })]), true);
  assert.equal(can(draft, [request({ status: "Rejected" })]), true);
  assert.equal(can({ id: "po1", status: "Issued" }, []), false);
});

test("requests come newest first, and a request's last action is by its time", () => {
  const requests = poIssueRequests(
    [request({ id: "old" }), request({ id: "new", createdAt: { seconds: 300 } }), request({ id: "other", poId: "po2" })],
    "po1",
  );
  assert.deepEqual(requests.map((entry) => entry.id), ["new", "old"]);
  assert.equal(lastIssueAction(request()), null);
  const last = lastIssueAction(
    request({
      actionLogs: [
        { action: "Needs Correction", timestamp: { seconds: 20 } },
        { action: "Approve", timestamp: { seconds: 10 } },
      ],
    }),
  );
  assert.equal(last.action, "Needs Correction");
});

test("what can be a signed copy", () => {
  assert.equal(signedCopyProblem({ name: "PO signed.PDF", size: 10 }), "");
  assert.equal(signedCopyProblem({ name: "scan.jpeg", size: 10 }), "");
  assert.match(signedCopyProblem({ name: "order.docx", size: 10 }), /PDF/);
  assert.match(signedCopyProblem({ name: "scan.pdf", size: 0 }), /empty/);
  assert.match(signedCopyProblem({ name: "scan.pdf", size: 26 * 1024 * 1024 }), /25 MB/);
  assert.equal(
    signedCopyPath("p1", "po1", "PO 12 (signed).pdf", 5),
    "project-management/purchase-orders/p1/po1/approved-5-PO_12__signed_.pdf",
  );
});

test("the supply sheet has a row for each line still on order", () => {
  const po = {
    id: "po1",
    items: [
      item({ poLineId: "a", boqItemId: "boq1" }),
      item({ poLineId: "b", cancelledQty: 10 }),
      item({ poLineId: "c", boqItemId: "boq2" }),
    ],
  };
  const lines = poLineProgress(
    po,
    {
      balances: { mc: [{ poId: "po1", poLineId: "a", approvedQty: 4 }] },
      register: { mc: new Map([["boq2", { status: "Cleared", poId: "po1" }]]) },
    },
    new Set(["boq2"]),
  );
  const rows = poSupplyExportRows(po, lines, (id) => `SL ${id}`);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].line, 1);
  assert.equal(rows[0].mc, 4);
  assert.equal(rows[0].next, "Manufacturing Clearance");
  assert.equal(rows[1].line, 3);
  assert.equal(rows[1].boqSlNo, "SL boq2");
  assert.equal(rows[1].mc, "Cleared");
  assert.equal(rows[1].inspection, "Not needed");
  assert.equal(rows[1].next, "Dispatch Instruction");
});
