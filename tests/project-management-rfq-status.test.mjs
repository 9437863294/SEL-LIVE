import assert from "node:assert/strict";
import test from "node:test";
import { isRfqEnded, rfqStatusByItems } from "../src/lib/rfq.ts";

const open = {};
const taken = { awardedVendorId: "v1" };

test("an RFQ stands where its awarded items put it", () => {
  assert.equal(rfqStatusByItems([open, open], "Sent"), "Sent");
  assert.equal(rfqStatusByItems([open, open], "Draft"), "Draft");
  assert.equal(rfqStatusByItems([taken, open], "Sent"), "Partially Awarded");
  assert.equal(rfqStatusByItems([taken, taken], "Partially Awarded"), "Awarded");
});

test("an order that is cancelled gives its items back", () => {
  assert.equal(rfqStatusByItems([taken, open], "Awarded"), "Partially Awarded");
  assert.equal(rfqStatusByItems([open, open], "Awarded"), "Sent");
});

test("a closed or cancelled RFQ stays so, whatever happens to its items", () => {
  for (const status of ["Closed", "Cancelled"]) {
    assert.ok(isRfqEnded(status));
    assert.equal(rfqStatusByItems([taken, taken], status), status);
  }
  assert.equal(isRfqEnded("Awarded"), false);
  assert.equal(isRfqEnded(undefined), false);
});
