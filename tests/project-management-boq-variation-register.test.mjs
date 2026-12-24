import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_VARIATION_FILTERS,
  VARIATION_EXPORT_COLUMNS,
  filterVariations,
  pendingElsewhere,
  readVariationLine,
  sortVariations,
  validateVariationDraft,
  variationCounts,
  approvedInAll,
  variationEffect,
  variationExportRow,
  variationExtra,
  variationFiltersFor,
  variationProjects,
  variationRequestFigures,
} from "../src/lib/project-management-boq-variation-register.ts";
import { approvedBeyondSurvey } from "../src/lib/project-management-variations.ts";

const on = (iso) => ({ toMillis: () => Date.parse(iso), toDate: () => new Date(iso) });
const variation = (changes) => ({
  id: "v1",
  projectMappingId: "m1",
  projectManagementProjectName: "Line 1",
  globalProjectId: "p1",
  globalProjectName: "Line 1",
  boqItemId: "b1",
  boqSlNo: "1.1",
  description: "Suspension tower",
  boqQty: 100,
  requestedQty: 120,
  variancePct: 20,
  reason: "Route changed",
  requestedBy: "u1",
  requestedByName: "Asha",
  requestedOn: on("2026-12-01T10:00:00Z"),
  status: "Pending",
  ...changes,
});

test("a line is read whatever its import stored as text", () => {
  assert.deepEqual(readVariationLine({ QTY: "1,200", "Unit Rate": "2,500.50", Unit: " Nos " }), {
    quantity: 1200,
    surveyedQty: null,
    approvedQty: 0,
    unit: "Nos",
    rate: 2500.5,
  });
  assert.equal(readVariationLine({}).rate, null);
});

test("the register lists what was asked for above the BOQ of the day, never less than nothing", () => {
  assert.equal(variationExtra({ requestedQty: 120, boqQty: 100 }), 20);
  assert.equal(variationExtra({ requestedQty: 80, boqQty: 100 }), 0);
  assert.equal(variationExtra({ requestedQty: 120, boqQty: NaN }), null);
});

test("the effect of a first approval is the quantity asked for", () => {
  const line = readVariationLine({ QTY: 100, Unit: "Nos", "Unit Rate": 1000 });
  assert.deepEqual(variationEffect({ requestedQty: 120, boqQty: 100 }, line, 5), {
    extra: 20,
    approvedBefore: 0,
    approvedAfter: 20,
    allowedBefore: 105,
    allowedAfter: 125,
    inSurvey: 0,
    allowedPlain: 120,
    value: 20000,
    boqQtyNow: null,
  });
});

const effectOf = (requestedQty, item, tolerance = 0, boqQty = 100) =>
  variationEffect({ requestedQty, boqQty }, readVariationLine({ QTY: 100, ...item }), tolerance);

test("a second approval brings the line to what was asked for in all, not to the sum of both", () => {
  const line = { variationApprovedQty: 20, "Unit Rate": 10 };
  const second = effectOf(150, line);
  assert.deepEqual([second.extra, second.approvedAfter, second.allowedAfter, second.value], [30, 50, 150, 300]);
  assert.equal(approvedInAll(readVariationLine({ QTY: 100, ...line })), 120);

  // Asking again for what is approved, or for less, changes nothing.
  for (const quantity of [120, 110, 90]) {
    const again = effectOf(quantity, line, 5);
    assert.deepEqual([again.extra, again.approvedAfter, again.allowedAfter], [0, 20, 125], String(quantity));
  }
});

test("the excess a survey found is counted once", () => {
  // The survey screen asks for the variation with the surveyed quantity.
  const found = effectOf(120, { surveyedQty: 120 }, 5);
  assert.deepEqual([found.extra, found.approvedAfter, found.inSurvey], [20, 20, 20]);
  assert.deepEqual([found.allowedBefore, found.allowedAfter, found.allowedPlain], [126, 126, 120]);

  // Asked for beyond the survey: only the part beyond it is new.
  const beyond = effectOf(130, { surveyedQty: 120 });
  assert.deepEqual([beyond.extra, beyond.inSurvey, beyond.allowedBefore, beyond.allowedAfter], [30, 20, 120, 130]);

  // Surveyed above everything asked for: the survey stands.
  assert.equal(effectOf(120, { surveyedQty: 140 }).allowedAfter, 140);

  // A survey below the BOQ takes nothing off the extra, so the line falls short of the request.
  const below = effectOf(120, { surveyedQty: 90 });
  assert.deepEqual([below.extra, below.inSurvey, below.allowedPlain], [20, 0, 110]);
});

test("approvedBeyondSurvey never gives back more than was approved, or less than nothing", () => {
  assert.equal(approvedBeyondSurvey(100, null, 20), 20);
  assert.equal(approvedBeyondSurvey(100, undefined, 20), 20);
  assert.equal(approvedBeyondSurvey(100, 100, 20), 20);
  assert.equal(approvedBeyondSurvey(100, 80, 20), 20);
  assert.equal(approvedBeyondSurvey(100, 115, 20), 5);
  assert.equal(approvedBeyondSurvey(100, 200, 20), 0);
  assert.equal(approvedBeyondSurvey(100, 200, 0), 0);
});

test("a BOQ quantity changed since the request is told, and the extra is counted from the new one", () => {
  const raised = effectOf(130, { QTY: 110 });
  assert.deepEqual([raised.boqQtyNow, raised.extra, raised.allowedAfter], [110, 20, 130]);
  assert.equal(effectOf(130, {}, 0, NaN).boqQtyNow, null, "nothing was recorded to compare with");
  assert.equal(effectOf(130, {}, 0, NaN).extra, 30);
  assert.equal(effectOf(NaN, {}), null);
});

test("fractions do not look like a change, and add up to what was asked for", () => {
  const fractions = effectOf(0.7, { QTY: 0.1, variationApprovedQty: 0.2 }, 0, 0.1);
  assert.deepEqual([fractions.extra, fractions.approvedAfter, fractions.allowedAfter, fractions.boqQtyNow], [0.4, 0.6, 0.7, null]);
});

test("a request below the BOQ allows nothing extra", () => {
  const effect = effectOf(90, {}, 5);
  assert.equal(effect.extra, 0);
  assert.equal(effect.allowedAfter, effect.allowedBefore);
});

test("a request says what is missing", () => {
  assert.deepEqual(validateVariationDraft({ mappingId: "m", boqItemId: "b", quantity: "1,250.5", reason: "Yes" }), {});
  assert.deepEqual(Object.keys(validateVariationDraft({ mappingId: "", boqItemId: "", quantity: " ", reason: " " })), [
    "mappingId",
    "boqItemId",
    "quantity",
    "reason",
  ]);
  const quantityOf = (quantity) => validateVariationDraft({ mappingId: "m", boqItemId: "b", quantity, reason: "r" }).quantity;
  assert.match(quantityOf("twelve"), /number/);
  assert.match(quantityOf("0"), /above zero/);
  assert.deepEqual(variationRequestFigures(1250, readVariationLine({ QTY: "1,000" })), {
    boqQty: 1000,
    requestedQty: 1250,
    variancePct: 25,
  });
});

test("waiting requests come first, then the newest, whichever way they were decided", () => {
  const rows = [
    variation({ id: "a", status: "Approved", requestedOn: on("2026-12-01T00:00:00Z") }),
    variation({ id: "b", status: "Rejected", requestedOn: on("2026-12-03T00:00:00Z") }),
    variation({ id: "c", status: "Approved", requestedOn: on("2026-12-02T00:00:00Z") }),
    variation({ id: "d", requestedOn: on("2026-11-01T00:00:00Z") }),
    variation({ id: "e", requestedOn: undefined }),
  ];
  const order = ["d", "e", "b", "c", "a"];
  assert.deepEqual(sortVariations(rows).map((row) => row.id), order);
  assert.deepEqual(sortVariations([...rows].reverse()).map((row) => row.id), order);
});

test("the register is searched by any words, and narrowed by status and project", () => {
  const rows = [
    variation({ id: "a" }),
    variation({ id: "b", status: "Rejected", decisionNote: "Use the spare stock", globalProjectId: "p2", projectManagementProjectName: "Line 2" }),
  ];
  const ids = (changes) => filterVariations(rows, { ...NO_VARIATION_FILTERS, ...changes }).map((row) => row.id);
  assert.deepEqual(ids({}), ["a", "b"]);
  assert.deepEqual(ids({ search: "tower SPARE" }), ["b"]);
  assert.deepEqual(ids({ status: "Pending" }), ["a"]);
  assert.deepEqual(ids({ project: "p2" }), ["b"]);
  assert.deepEqual(variationCounts(rows), { Pending: 1, Approved: 0, Rejected: 1 });
  assert.deepEqual(variationProjects(rows), [
    { id: "p1", name: "Line 1" },
    { id: "p2", name: "Line 2" },
  ]);
});

test("with a project open the list starts on it, and says what waits on the others", () => {
  const rows = [
    variation({ id: "a", globalProjectId: "p1" }),
    variation({ id: "b", globalProjectId: "p2", projectManagementProjectName: "Line 2" }),
    variation({ id: "c", globalProjectId: "p2", projectManagementProjectName: "Line 2", status: "Approved" }),
  ];
  assert.deepEqual(filterVariations(rows, variationFiltersFor("p1")).map(({ id }) => id), ["a"]);
  assert.deepEqual(filterVariations(rows, variationFiltersFor(null)).length, 3);
  assert.equal(pendingElsewhere(rows, "p1"), 1);
  assert.equal(pendingElsewhere(rows, "p3"), 2);
  assert.equal(pendingElsewhere(rows, "all"), 0);
  // The open project can be chosen again even when nobody has asked for anything on it.
  assert.deepEqual(variationProjects(rows, { id: "p3", name: "Empty line" }).map(({ name }) => name), ["Empty line", "Line 1", "Line 2"]);
  // Its requests carry the name they were made under; that is the one shown.
  assert.deepEqual(variationProjects(rows, { id: "p1", name: "" })[0], { id: "p1", name: "Line 1" });
});

test("the Excel row fills every column, with dates as dates and nothing invented", () => {
  const row = variationExportRow(variation({ boqQty: NaN }));
  assert.deepEqual(Object.keys(row), VARIATION_EXPORT_COLUMNS.map((column) => column.key));
  assert.ok(row.requestedOn instanceof Date);
  assert.equal(row.boqQty, null);
  assert.equal(row.extra, null);
  assert.equal(row.decidedOn, null);
});

test("a request made just after midnight keeps its day in Excel, which reads dates in UTC", () => {
  const early = new Date(2026, 11, 5, 0, 30);
  const row = variationExportRow(variation({ requestedOn: { toMillis: () => early.getTime(), toDate: () => early } }));
  assert.equal(row.requestedOn.toISOString(), "2026-12-05T00:00:00.000Z");
});
