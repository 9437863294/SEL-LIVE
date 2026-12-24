import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actionsForRequest,
  comparePoRequests,
  isDeadRequest,
  matchesPoRequest,
  poRequestOrderState,
  requestNote,
} from "../src/lib/project-management-po-stage.ts";

const orders = new Map([
  ["draft", { status: "Draft" }],
  ["issued", { status: "Issued" }],
  ["received", { status: "Received" }],
  ["cancelled", { status: "Cancelled" }],
]);
const request = (over = {}) => ({
  id: "r1",
  poId: "draft",
  poNumber: "PO-20261201-A1",
  vendorName: "Alpha Conductors",
  requestedByName: "Asha Rao",
  exceptions: [],
  totalAmount: 100,
  createdAt: { seconds: 100 },
  ...over,
});
const ACTIONS = [{ name: "Approve" }, { name: "Reject" }, { name: "Needs Correction" }];

test("an order that is no longer a draft is told apart from one nobody could read", () => {
  assert.equal(poRequestOrderState("draft", orders), "draft");
  assert.equal(poRequestOrderState("issued", orders), "issued");
  assert.equal(poRequestOrderState("received", orders), "issued");
  assert.equal(poRequestOrderState("cancelled", orders), "cancelled");
  assert.equal(poRequestOrderState("gone", orders), "deleted");
  assert.equal(poRequestOrderState("gone", null), "unread");
  assert.deepEqual(["draft", "issued", "cancelled", "deleted", "unread"].map(isDeadRequest), [
    false,
    true,
    true,
    true,
    false,
  ]);
});

test("a dead request can only be rejected, unless the stage has no Reject", () => {
  const waiting = { status: "Pending" };
  assert.deepEqual(actionsForRequest(waiting, "draft", ACTIONS), ACTIONS);
  assert.deepEqual(actionsForRequest(waiting, "unread", ACTIONS), ACTIONS);
  assert.deepEqual(actionsForRequest(waiting, "cancelled", ACTIONS), [{ name: "Reject" }]);
  const approveOnly = [{ name: "Approve" }];
  assert.deepEqual(actionsForRequest(waiting, "cancelled", approveOnly), approveOnly);

  assert.equal(requestNote(waiting, "draft", true), "");
  assert.equal(requestNote(waiting, "unread", true), "");
  assert.match(requestNote(waiting, "cancelled", true), /cancelled.*Reject the request to close it\.$/);
  assert.doesNotMatch(requestNote(waiting, "deleted", false), /Reject/);
});

test("an order changed after it was sent back waits for the buyer, not for an approval", () => {
  const sentBack = { status: "Needs Correction" };
  assert.deepEqual(actionsForRequest(sentBack, "draft", ACTIONS), ACTIONS);
  assert.equal(requestNote(sentBack, "draft", true), "");
  const changed = { ...sentBack, orderChangedAt: { seconds: 5 } };
  assert.deepEqual(actionsForRequest(changed, "draft", ACTIONS).map((action) => action.name), ["Reject", "Needs Correction"]);
  assert.match(requestNote(changed, "draft", true), /once the buyer has sent it again/);
  // Sent again, it is a request like any other.
  assert.deepEqual(actionsForRequest({ ...changed, status: "Pending" }, "draft", ACTIONS), ACTIONS);
});

test("the search reads the order's items too, with its words in any order", () => {
  const order = { items: [{ description: "Earth wire 7/3.66 mm GSS" }] };
  assert.ok(matchesPoRequest(request(), order, "  "));
  assert.ok(matchesPoRequest(request(), order, "gss alpha"));
  assert.ok(matchesPoRequest(request(), undefined, "a1 rao"));
  assert.ok(!matchesPoRequest(request(), undefined, "gss"));
  assert.ok(matchesPoRequest(request({ exceptions: [{ kind: "flow-down", label: "Warranty period" }] }), order, "warranty"));
  assert.ok(matchesPoRequest(request({ exceptions: undefined }), order, "alpha"));
});

test("what is due first comes first, and a request without a deadline last", () => {
  const rows = [
    request({ id: "none", createdAt: { seconds: 3 }, totalAmount: "2,500" }),
    request({ id: "late", deadline: { seconds: 50 }, createdAt: { seconds: 2 }, totalAmount: 900 }),
    request({ id: "early", deadline: { seconds: 10 }, createdAt: { seconds: 9 }, totalAmount: 1000 }),
  ];
  const order = (sort) => [...rows].sort(comparePoRequests[sort]).map((row) => row.id);
  assert.deepEqual(order("due"), ["early", "late", "none"]);
  assert.deepEqual(order("oldest"), ["late", "none", "early"]);
  assert.deepEqual(order("value"), ["none", "early", "late"]);
});
