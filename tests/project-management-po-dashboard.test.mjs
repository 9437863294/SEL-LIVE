import assert from "node:assert/strict";
import { test } from "node:test";
import { summarisePurchaseOrders } from "../src/lib/project-management-po-dashboard.ts";
import { NO_PO_FILTERS, filterPurchaseOrders } from "../src/lib/project-management-po-register.ts";

const reader = { userId: "me", stageCount: 2, today: "2026-12-23", now: Date.parse("2026-12-23T10:00:00Z") };
const order = (id, over = {}) => ({
  id,
  poNumber: id,
  vendorId: "v1",
  vendorName: "Alpha",
  poDate: "2026-12-01",
  endDate: "2027-01-10",
  status: "Issued",
  totalAmount: 1000,
  items: [],
  ...over,
});
const request = (id, poId, over = {}) => ({
  id,
  poId,
  status: "Pending",
  currentStepIndex: 0,
  assignees: ["me"],
  exceptions: [],
  ...over,
});

test("orders are counted by status, and a draft commits nothing", () => {
  const orders = [
    order("d1", { status: "Draft", totalAmount: 500 }),
    order("d2", { status: "Draft", totalAmount: "1,500" }),
    order("i1", { endDate: "2026-12-22" }),
    order("i2", { vendorId: "v2", endDate: "" }),
    order("r1", { status: "Received", endDate: "2026-11-30" }),
    order("c1", { status: "Cancelled", totalAmount: 9000, endDate: "2026-12-05" }),
  ];
  const summary = summarisePurchaseOrders(orders, [request("a1", "d1"), request("a2", "c1")], reader);
  assert.equal(summary.total, 6);
  assert.equal(summary.vendors, 2);
  assert.deepEqual(summary.byStatus, {
    Draft: { count: 2, value: 2000 },
    Issued: { count: 2, value: 2000 },
    Received: { count: 1, value: 1000 },
    Cancelled: { count: 1, value: 9000 },
  });
  assert.equal(summary.committedValue, 3000);
  // The cancelled order's request is still open, but it is not a draft in approval.
  assert.equal(summary.draftsInApproval, 1);
  assert.equal(summary.withoutEndDate, 1);
});

test("overdue is what the register's Overdue filter shows", () => {
  const orders = [
    order("late", { endDate: "2026-12-22" }),
    order("today", { endDate: "2026-12-23" }),
    order("late-draft", { status: "Draft", endDate: "2026-10-01" }),
    order("received-late", { status: "Received", endDate: "2026-10-01" }),
  ];
  const summary = summarisePurchaseOrders(orders, [], reader);
  const listed = filterPurchaseOrders(orders, { ...NO_PO_FILTERS, due: "overdue" }, { today: reader.today, inApproval: new Set() });
  assert.equal(summary.overdue, 2);
  assert.equal(summary.overdue, listed.length);
  assert.equal(summary.issuedOverdue, 1);
  assert.equal(summary.dueThisMonth, 2);
});

test("each stage's load follows the stage pages, and what cannot move is told apart", () => {
  const orders = [order("d1", { status: "Draft" }), order("d2", { status: "Draft" }), order("gone", { status: "Cancelled" })];
  const summary = summarisePurchaseOrders(
    orders,
    [
      request("a1", "d1", { deadline: new Date("2026-12-20T10:00:00Z") }),
      request("a2", "d2", { status: "In Progress", currentStepIndex: 1, assignees: ["somebody"] }),
      request("a3", "d2", { status: "Needs Correction", deadline: new Date("2026-12-01T10:00:00Z") }),
      request("a4", "d1", { currentStepIndex: 1, assignees: [] }),
      request("a5", "d1", { currentStepIndex: 5, assignees: undefined }),
      request("a6", "gone", { currentStepIndex: 1 }),
      request("a7", "d1", { status: "Approved", currentStepIndex: -1 }),
      request("a8", "d1", { status: "Rejected", currentStepIndex: -1 }),
    ],
    reader,
  );
  assert.deepEqual(summary.approval, {
    byStage: [
      { waiting: 2, sentBack: 0 },
      { waiting: 3, sentBack: 0 },
    ],
    stranded: 1,
    unassigned: 2,
    pastDeadline: 2,
    mine: 3,
  });
  assert.equal(summary.sentBack, 1);
  assert.deepEqual(summary.myStages, [0, 1]);
  assert.equal(summary.dead, 1);
  assert.equal(summary.deadStage, 1);
});

test("the months go by the PO date, and a cancelled order adds no value", () => {
  const summary = summarisePurchaseOrders(
    [
      order("a", { poDate: "2026-12-05" }),
      order("b", { poDate: "2026-12-31", status: "Cancelled" }),
      order("c", { poDate: "2026-07-01" }),
      order("d", { poDate: "2026-06-30" }),
      order("e", { poDate: undefined }),
    ],
    [],
    reader,
  );
  assert.deepEqual(
    summary.months.map(({ key, count, value }) => [key, count, value]),
    [
      ["2026-07", 1, 1000],
      ["2026-08", 0, 0],
      ["2026-09", 0, 0],
      ["2026-10", 0, 0],
      ["2026-11", 0, 0],
      ["2026-12", 2, 1000],
    ],
  );
});
