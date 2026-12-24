import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_COMPANY_PROFILE, companyTaxLine } from "../src/lib/company-profile.ts";
import { resolveRegistrationsDoc } from "../src/lib/gst-registrations.ts";
import {
  companyGstins,
  gstinsForOrder,
  poBudgetComparison,
  poCopyStanding,
  poDeliveryText,
  poSiteText,
  profileForCopy,
  projectGstin,
  vendorCopyGaps,
} from "../src/lib/project-management-po-print.ts";
import { poBoqFacts, poTermFacts } from "../src/lib/project-management-po-record.ts";

const ODISHA = "21AAAAA0000A1Z5";
const BIHAR = "10AAAAA0000A1Z8";
const ASSAM = "18AAAAA0000A1Z2";

const registration = (id, gstin, stateName, over = {}) => ({
  id,
  gstin,
  stateCode: gstin.slice(0, 2),
  stateName,
  label: stateName,
  active: true,
  ...over,
});
const stored = (over = {}) =>
  resolveRegistrationsDoc({
    registrations: [registration("od", ODISHA, "Odisha"), registration("br", BIHAR, "Bihar")],
    attribution: { defaultRegistrationId: "od" },
    maps: { byProject: { p1: "br" }, byDepartment: {} },
    ...over,
  });
const profile = {
  ...DEFAULT_COMPANY_PROFILE,
  gstRegistrations: [
    { gstin: ASSAM, state: "Assam", label: "", primary: false },
    { gstin: ODISHA, state: "Odisha", label: "Head office", primary: true },
  ],
};

test("only a copy the vendor may not act on says where it stands", () => {
  assert.equal(poCopyStanding({ status: "Draft" }), "Draft, not issued");
  assert.equal(poCopyStanding({ status: "Cancelled" }), "Cancelled, not valid");
  assert.equal(poCopyStanding({ status: "Issued" }), "");
  assert.equal(poCopyStanding({ status: "Received" }), "");
});

test("delivery is said in words, whichever dates the order has", () => {
  assert.equal(poDeliveryText({ startDate: "2026-12-01", endDate: "2027-01-31" }), "01 Dec 2026 to 31 Jan 2027");
  assert.equal(poDeliveryText({ endDate: "2027-01-31" }), "By 31 Jan 2027");
  assert.equal(poDeliveryText({ startDate: "2026-12-01", endDate: "2026-12-01" }), "By 01 Dec 2026");
  assert.equal(poDeliveryText({ startDate: "2026-12-01" }), "From 01 Dec 2026");
  assert.equal(poDeliveryText({ startDate: "", endDate: undefined }), "");
});

test("the site and its place are printed once when they say the same", () => {
  assert.equal(poSiteText({ projectSite: "220 kV Kesinga", location: "Kalahandi" }), "220 kV Kesinga, Kalahandi");
  assert.equal(poSiteText({ projectSite: "Kesinga, Kalahandi", location: "kalahandi" }), "Kesinga, Kalahandi");
  assert.equal(poSiteText({ location: " Kalahandi " }), "Kalahandi");
  assert.equal(poSiteText(undefined), "");
});

test("the GSTINs come from Expenses, without the closed ones, or from the profile when it has none", () => {
  const closed = stored({
    registrations: [registration("od", ODISHA, "Odisha"), registration("br", BIHAR, "Bihar", { active: false })],
  });
  assert.deepEqual(companyGstins(closed, profile), [{ gstin: ODISHA, state: "Odisha", label: "Odisha" }]);
  assert.deepEqual(companyGstins(null, profile), [
    { gstin: ASSAM, state: "Assam", label: "Assam" },
    { gstin: ODISHA, state: "Odisha", label: "Head office" },
  ]);
  assert.deepEqual(companyGstins(resolveRegistrationsDoc(undefined), { gstRegistrations: [] }), []);
});

test("an order is billed to its project's registration, then the default, then the main one", () => {
  assert.equal(projectGstin(stored(), profile, "p1"), BIHAR);
  assert.equal(projectGstin(stored(), profile, "p2"), ODISHA);
  assert.equal(projectGstin(null, profile, "p1"), ODISHA);
  assert.equal(projectGstin(null, { ...profile, gstRegistrations: [] }, "p1"), "");
  // The rule points at a registration that was closed since: never offered, so never chosen.
  const closed = stored({
    registrations: [registration("od", ODISHA, "Odisha"), registration("br", BIHAR, "Bihar", { active: false })],
  });
  assert.equal(projectGstin(closed, profile, "p1"), ODISHA);
});

test("the letterhead gives the GSTIN the order is billed to, and nothing else of the profile changes", () => {
  const printed = profileForCopy(profile, { gstin: BIHAR, state: "Bihar", label: "Bihar" }, "Draft");
  assert.match(companyTaxLine(printed), new RegExp(`GSTIN ${BIHAR}`));
  assert.equal(printed.design.letterhead.watermark, "Draft");
  assert.deepEqual(printed.gstRegistrations.map((entry) => [entry.gstin, entry.primary]), [
    [BIHAR, true],
    [ASSAM, false],
    [ODISHA, false],
  ]);
  assert.equal(profile.gstRegistrations[1].primary, true);
  const plain = profileForCopy(profile, null, "");
  assert.equal(plain.design, profile.design);
  assert.equal(plain.gstRegistrations, profile.gstRegistrations);
});

test("the buyer is told what the vendor's copy is short of", () => {
  const complete = { address: "Plot 4", gstin: ODISHA };
  const issued = { status: "Issued", terms: "" };
  const gaps = (over) => vendorCopyGaps({ po: issued, vendor: complete, companyGstin: ODISHA, liveGstins: [ODISHA, BIHAR], ...over });
  assert.deepEqual(gaps({}), []);
  assert.deepEqual(gaps({ vendor: { address: " " } }), ["Vendor Management has no address or GSTIN for this vendor."]);
  assert.equal(gaps({ vendor: null, companyGstin: "" }).length, 2);
  // Asked only while the order can still be changed, and not of one that gives a percentage, 0 included.
  assert.equal(gaps({ po: { status: "Draft", terms: "30 days credit" } }).length, 1);
  assert.equal(gaps({ po: { status: "Draft", terms: "30 days credit", gstPct: null } }).length, 1);
  assert.equal(gaps({ po: { status: "Draft", terms: "Taxes extra" } }).length, 0);
  assert.equal(gaps({ po: { status: "Draft", terms: "18% gst extra" } }).length, 0);
  assert.equal(gaps({ po: { status: "Draft", gstPct: 0 } }).length, 0);
  // The GSTIN the order names is the one the vendor should read.
  assert.deepEqual(gaps({ po: { ...issued, billToGstin: ODISHA } }), []);
  assert.deepEqual(gaps({ po: { ...issued, billToGstin: ODISHA }, companyGstin: BIHAR }), [
    `The order is billed to ${ODISHA}, but this copy says ${BIHAR}.`,
  ]);
  assert.match(gaps({ po: { ...issued, billToGstin: ASSAM }, companyGstin: ASSAM })[0], /no longer in use/);
});

test("an order keeps the GSTIN it was given, even one that was closed since", () => {
  const closed = stored({
    registrations: [registration("od", ODISHA, "Odisha"), registration("br", BIHAR, "Bihar", { active: false })],
  });
  const numbers = (own) => gstinsForOrder(closed, profile, own).map((entry) => [entry.gstin, entry.label]);
  assert.deepEqual(numbers(undefined), [[ODISHA, "Odisha"]]);
  assert.deepEqual(numbers(ODISHA), [[ODISHA, "Odisha"]]);
  assert.deepEqual(numbers(BIHAR), [[ODISHA, "Odisha"], [BIHAR, "Bihar"]]);
  assert.deepEqual(numbers(ASSAM), [[ODISHA, "Odisha"], [ASSAM, "On this order"]]);
});

test("the budget comparison is the one the print has always made, and says what had no budget", () => {
  const boq = new Map([
    ["b1", poBoqFacts({ "Budget Price": 12 })],
    ["b2", poBoqFacts({})],
  ]);
  const po = {
    totalAmount: 1500,
    items: [
      { boqItemId: "b1", qty: 100, rate: 10, amount: 1000 },
      { boqItemId: "b2", qty: 5, rate: 100, amount: 500 },
    ],
  };
  assert.deepEqual(poBudgetComparison(po, boq), { total: 1200, variance: -300, missing: 1, missingValue: 500 });
  assert.deepEqual(poBudgetComparison({ totalAmount: 0, items: undefined }, boq), {
    total: 0,
    variance: 0,
    missing: 0,
    missingValue: 0,
  });
});

test("a term is said in words, and left empty when the order has none", () => {
  const texts = (po) => poTermFacts(po).map((fact) => fact.value);
  assert.deepEqual(texts({ paymentTerms: "30 days ", deliveryTime: "4 weeks", warrantyMonths: 12, ldRatePct: 0.5, ldCapPct: 5, performanceSecurityPct: 0 }), [
    "30 days",
    "4 weeks",
    "12 months",
    "0.5% a week",
    "5%",
    "0%",
  ]);
  assert.deepEqual(texts({ warrantyMonths: 1, ldRatePct: null }), ["", "", "1 month", "", "", ""]);
});
