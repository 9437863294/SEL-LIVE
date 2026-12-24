import assert from "node:assert/strict";
import { test } from "node:test";
import {
  payableLabel,
  poValue,
  poValueRows,
  termsFromQuote,
  termsFromQuotes,
  toPaisa,
} from "../src/lib/project-management-po-commercial.ts";

const rowsOf = (po, label) => poValueRows(poValue(po), label).map((row) => [row.label, row.amount]);

test("half a paisa goes up, whatever a computer makes of the fraction", () => {
  assert.equal(toPaisa(1.005), 1.01);
  assert.equal(toPaisa(0.1 + 0.2), 0.3);
  assert.equal(toPaisa(12345678.904999), 12345678.9);
  assert.ok(Object.is(toPaisa(-0.001), 0));
});

test("the total is basic, less discount, plus charges, with GST on what is left", () => {
  const value = poValue({
    totalAmount: 100000,
    discountAmount: 2500,
    packingForwardingAmount: 1000,
    freightAmount: 4000.55,
    insuranceAmount: 250,
    gstPct: 18,
  });
  assert.equal(value.taxable, 102750.55);
  assert.equal(value.gst, 18495.1);
  assert.equal(value.payable, 121245.65);
  assert.deepEqual(poValueRows(value), [
    { key: "basic", label: "Basic value", amount: 100000, kind: "sum" },
    { key: "discountAmount", label: "Less discount", amount: -2500, kind: "part" },
    { key: "packingForwardingAmount", label: "Packing and forwarding", amount: 1000, kind: "part" },
    { key: "freightAmount", label: "Freight", amount: 4000.55, kind: "part" },
    { key: "insuranceAmount", label: "Insurance", amount: 250, kind: "part" },
    { key: "taxable", label: "Taxable value", amount: 102750.55, kind: "sum" },
    { key: "gst", label: "GST 18%", amount: 18495.1, kind: "part" },
    { key: "payable", label: "Total payable", amount: 121245.65, kind: "total" },
  ]);
  // Every line shown adds up to the last one.
  const parts = poValueRows(value).filter((row) => row.kind === "part").reduce((sum, row) => sum + row.amount, value.basic);
  assert.equal(toPaisa(parts), value.payable);
});

test("only what is on record is said, and an order from before has nothing to say", () => {
  const old = poValue({ totalAmount: 5000 });
  assert.deepEqual([old.hasTerms, old.payable, old.gstPct, poValueRows(old)], [false, 5000, null, []]);
  assert.equal(poValue({ totalAmount: 5000, discountAmount: null, gstPct: null, freightAmount: 0 }).hasTerms, false);
  assert.deepEqual(rowsOf({ totalAmount: 5000, gstPct: 12 }), [["Basic value", 5000], ["GST 12%", 600], ["Total payable", 5600]]);
  // No GST at all is an answer; not saying is another.
  assert.deepEqual(rowsOf({ totalAmount: 5000, gstPct: 0 }), [["Basic value", 5000], ["GST 0%", 0], ["Total payable", 5000]]);
  assert.deepEqual(rowsOf({ totalAmount: 5000, freightAmount: 100 }), [["Basic value", 5000], ["Freight", 100], ["Total, GST not stated", 5100]]);
  assert.equal(rowsOf({ totalAmount: 5000, freightAmount: 100 }, "Total").at(-1)[0], "Total");
  assert.equal(payableLabel(0), "Total payable");
});

test("a discount above everything leaves nothing to pay, not less than nothing", () => {
  assert.deepEqual([poValue({ totalAmount: 100, discountAmount: 500, gstPct: 18 }).taxable, poValue({ totalAmount: 100, discountAmount: 500, gstPct: 18 }).payable], [0, 0]);
});

const QUOTE = {
  items: [
    { rfqItemId: "i1", rate: 500, amount: 50000 },
    { rfqItemId: "i2", rate: 20, amount: 800 },
    { rfqItemId: "i3", rate: 0, amount: 0 },
  ],
  discountAmount: 1000,
  packingForwardingAmount: 0,
  freightAmount: 2500,
  gstPct: 18,
  paymentTerms: " 30 days credit ",
  deliveryTime: "",
};

test("an order with every quoted item takes the lump sums whole", () => {
  // The third item has no rate: it was not quoted, so it is not missed.
  assert.deepEqual(termsFromQuote(QUOTE, ["i1", "i2"]), {
    discountAmount: 1000,
    freightAmount: 2500,
    gstPct: 18,
    paymentTerms: "30 days credit",
  });
});

test("an order with some of them takes its share by value, to the paisa", () => {
  const first = termsFromQuote(QUOTE, ["i1"]);
  const second = termsFromQuote(QUOTE, ["i2"]);
  assert.deepEqual([first.discountAmount, first.freightAmount], [984.25, 2460.63]);
  assert.deepEqual([second.discountAmount, second.freightAmount], [15.75, 39.37]);
  assert.equal(toPaisa(first.freightAmount + second.freightAmount), 2500);
  assert.deepEqual([second.gstPct, second.paymentTerms], [18, "30 days credit"]);
  assert.deepEqual(termsFromQuote({ ...QUOTE, items: undefined, gstPct: 0 }, ["i1"]), { discountAmount: 1000, freightAmount: 2500, paymentTerms: "30 days credit" });
});

test("several quotes behind one order are added up, and differences are said or left to the buyer", () => {
  const other = { items: [{ rfqItemId: "x1", rate: 1, amount: 10 }], freightAmount: 100.1, gstPct: 18, paymentTerms: "Advance" };
  const lines = [{ rfqId: "r1", rfqItemId: "i1" }, { rfqId: "r1", rfqItemId: "i2" }, { rfqId: "r2", rfqItemId: "x1" }];
  const quotes = [{ rfqId: "r1", rfqNumber: "RFQ-1", quote: QUOTE }, { rfqId: "r2", rfqNumber: "RFQ-2", quote: other }];
  assert.deepEqual(termsFromQuotes(quotes, lines), {
    discountAmount: 1000,
    freightAmount: 2600.1,
    gstPct: 18,
    paymentTerms: "RFQ-1: 30 days credit; RFQ-2: Advance",
  });
  const twoRates = termsFromQuotes([quotes[0], { ...quotes[1], quote: { ...other, gstPct: 12, paymentTerms: "30 days credit" } }], lines);
  assert.deepEqual([twoRates.gstPct, twoRates.paymentTerms], [undefined, "30 days credit"]);
  assert.deepEqual(termsFromQuotes([], []), {});
});
