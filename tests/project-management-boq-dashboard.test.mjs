import assert from "node:assert/strict";
import test from "node:test";
import {
  boqGroupColumns,
  boqMargin,
  classifyBoqLines,
  groupBoqValue,
  summariseBoq,
} from "../src/lib/project-management-boq-dashboard.ts";

const line = (id, item) => ({ id, item: { Unit: "NOS", QTY: 10, ...item } });
const rows = [
  { id: "h", item: { Description: "Tower parts", "Total Amount": 999 } },
  line("1", { "Scope 2": "Supply", "Unit Rate": 80, "Budget Price": 60, "Category 1": "Towers" }),
  line("2", { "Scope 2": " supply ", "Total Amount": 200, "Category 1": "towers" }),
  line("3", { "Scope 2": "Civil", "Unit Rate": 5, "Budget Price": 6, "Category 1": "Foundations" }),
  line("4", { "Scope 2": "", "Category 1": "" }),
];

test("lines, value and budget are counted by scope, headings left out", () => {
  const { summary, lines } = summariseBoq(rows);
  assert.equal(summary.lines, 4);
  assert.equal(summary.sectionHeadings, 1);
  assert.equal(summary.contractValue, 800 + 200 + 50);
  assert.equal(summary.unpriced, 1);
  assert.deepEqual(summary.byScope.supply, { lines: 2, value: 1000, budget: 600, budgetedValue: 800 });
  assert.deepEqual(summary.byScope.civil, { lines: 1, value: 50, budget: 60, budgetedValue: 50 });
  assert.equal(summary.byScope.other.lines, 1);
  assert.equal(summary.budgeted, 2);
  assert.equal(lines.length, 4);
});

test("the margin compares a budget only with the lines it covers", () => {
  const { summary } = summariseBoq(rows);
  assert.deepEqual(boqMargin({ budgetedValue: summary.byScope.supply.budgetedValue, budget: 600 }), { amount: 200, pct: 25 });
  assert.deepEqual(boqMargin({ budgetedValue: 50, budget: 60 }), { amount: -10, pct: -20 });
  assert.equal(boqMargin({ budgetedValue: 0, budget: 0 }), null);
  assert.equal(boqMargin({ budgetedValue: 0, budget: 5 }).pct, null);
});

test("a column is offered only when the BOQ has at least two names in it", () => {
  const { lines } = summariseBoq(rows);
  assert.deepEqual(boqGroupColumns(lines), ["Category 1"]);
});

test("names that differ in case or spaces are one group; blank ones come last", () => {
  const { lines } = summariseBoq(rows);
  assert.deepEqual(
    groupBoqValue(lines, "Category 1").map(({ label, lines: count, value }) => [label, count, value]),
    [
      ["Towers", 2, 1000],
      ["Foundations", 1, 50],
      ["Not set", 1, 0],
    ],
  );
});

test("what does not fit is added up as one row, but one name is never hidden behind it", () => {
  const many = (count) =>
    summariseBoq(
      Array.from({ length: count }, (_, index) => line(String(index), { "Total Amount": 100 - index, Site: `Site ${index}` })),
    ).lines;
  assert.equal(groupBoqValue(many(4), "Site", 3).length, 4);
  const cut = groupBoqValue(many(6), "Site", 3);
  assert.deepEqual(cut.map(({ label }) => label), ["Site 0", "Site 1", "Site 2", "3 more"]);
  assert.equal(cut.at(-1).value, 97 + 96 + 95);
});

test("lines fall into A, B and C by the value they hold, largest first", () => {
  const { lines } = summariseBoq([
    line("a", { "Total Amount": 700 }),
    line("b", { "Total Amount": 200 }),
    line("c", { "Total Amount": 60 }),
    line("d", { "Total Amount": 40 }),
    line("e", {}),
  ]);
  assert.deepEqual(classifyBoqLines(lines), [
    { key: "A", lines: 2, value: 900 },
    { key: "B", lines: 1, value: 60 },
    { key: "C", lines: 1, value: 40 },
  ]);
  assert.equal(classifyBoqLines([]), null);
});
