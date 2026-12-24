import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BOQ_ADD_FIELDS,
  BOQ_ADD_KEYS,
  boqAddAmounts,
  boqAddHeadings,
  boqAddTotals,
  boqHeldLines,
  boqSerialKey,
  checkBoqAddText,
  isBoqAddChanged,
  newBoqAddText,
} from "../src/lib/project-management-boq-add.ts";

/** The form's standard settings: both scopes and the four locked boxes are required. */
const REQUIRED = new Set(["scope1", "scope2", "boqSlNo", "description", "unit", "qty"]);
const setting =
  (changes = {}) =>
  (key) => ({ visible: true, required: REQUIRED.has(key), label: BOQ_ADD_FIELDS[key], ...changes[key] });

const NOTHING = boqHeldLines([]);
const filled = (changes = {}) => ({
  ...newBoqAddText(),
  scope1: "Substation",
  scope2: "Supply",
  boqSlNo: "14.1",
  description: "33 kV panel",
  unit: "Nos",
  qty: "10",
  ...changes,
});
const check = (text, { settings, held = NOTHING, others = [] } = {}) =>
  checkBoqAddText({ text, setting: setting(settings), held, others });
const lineOf = (id, text) => ({ id, text, data: check(text).data });

describe("the blank form", () => {
  it("has every box, with MDL at No", () => {
    const text = newBoqAddText();
    assert.deepEqual(Object.keys(text), BOQ_ADD_KEYS);
    assert.equal(text.mdl, "No");
    assert.ok(BOQ_ADD_KEYS.every((key) => key === "mdl" || text[key] === ""));
  });

  it("keeps where the line belongs for the next one, and nothing else", () => {
    const next = newBoqAddText(filled({ site: "Angul", category1: "Panels", unitRate: "5", mdl: "Yes" }));
    assert.equal(next.scope1, "Substation");
    assert.equal(next.scope2, "Supply");
    assert.equal(next.site, "Angul");
    assert.equal(next.category1, "Panels");
    assert.equal(next.boqSlNo, "");
    assert.equal(next.unit, "");
    assert.equal(next.unitRate, "");
    assert.equal(next.mdl, "No");
  });

  it("knows whether anything was typed", () => {
    const opened = newBoqAddText();
    assert.equal(isBoqAddChanged(opened, newBoqAddText()), false);
    assert.equal(isBoqAddChanged(opened, { ...opened, site: "A" }), true);
  });
});

describe("what is stored", () => {
  it("is what the page has always stored", () => {
    const { data, problems } = check(
      filled({
        subDivision: "North",
        site: "Angul",
        category1: "Panels",
        category2: "Indoor",
        category3: "VCB",
        erpSlNo: "E-1",
        unitRate: "1200.5",
        budgetPrice: "1000",
        fiPercentage: "5",
        startDate: "2026-12-01",
        endDate: "2026-12-31",
        mdl: "Yes",
      }),
    );
    assert.deepEqual(problems, {});
    assert.deepEqual(data, {
      "Sub-Division": "North",
      Site: "Angul",
      "Scope 1": "Substation",
      "Scope 2": "Supply",
      "Category 1": "Panels",
      "Category 2": "Indoor",
      "Category 3": "VCB",
      "ERP SL NO": "E-1",
      "BOQ SL No": "14.1",
      Description: "33 kV panel",
      Unit: "Nos",
      MDL: "Yes",
      QTY: 10,
      "Unit Rate": 1200.5,
      "Total Amount": 12005,
      "Budget Price": 1000,
      "F&I %": 5,
      "F&I Price": 50,
      "Total Budget Price": 10000,
      "Start Date": "2026-12-01",
      "End Date": "2026-12-31",
    });
  });

  it("stores blank numbers as 0 and reads Indian grouping", () => {
    const { data, problems } = check(filled({ qty: "1,20,000.5" }));
    assert.deepEqual(problems, {});
    assert.equal(data.QTY, 120000.5);
    for (const name of ["Unit Rate", "Total Amount", "Budget Price", "F&I %", "F&I Price", "Total Budget Price"]) {
      assert.equal(data[name], 0, name);
    }
  });

  it("stores the words without the spaces around them", () => {
    const { data } = check(filled({ scope1: " Substation ", description: " 33 kV panel\n" }));
    assert.equal(data["Scope 1"], "Substation");
    assert.equal(data.Description, "33 kV panel");
  });

  it("keeps a Total Amount that was typed, zero included", () => {
    assert.equal(check(filled({ unitRate: "5", totalAmount: "49" })).data["Total Amount"], 49);
    assert.equal(check(filled({ unitRate: "5", totalAmount: "0" })).data["Total Amount"], 0);
  });
});

describe("the amounts while typing", () => {
  it("follow QTY × Unit Rate until a total is typed", () => {
    assert.deepEqual(boqAddAmounts(filled({ unitRate: "2.505" })), {
      amount: 25.05,
      isTyped: false,
      mismatch: null,
      fiPrice: 0,
      totalBudgetPrice: 0,
    });
    const typed = boqAddAmounts(filled({ unitRate: "5", totalAmount: "49" }));
    assert.equal(typed.amount, 49);
    assert.equal(typed.isTyped, true);
    assert.equal(typed.mismatch, 50);
  });

  it("call nothing wrong when the total agrees, or there is no rate to compare it with", () => {
    assert.equal(boqAddAmounts(filled({ unitRate: "5", totalAmount: "50.00" })).mismatch, null);
    assert.equal(boqAddAmounts(filled({ totalAmount: "50" })).mismatch, null);
  });

  it("are never NaN", () => {
    const amounts = boqAddAmounts(filled({ qty: "ten", unitRate: "x", totalAmount: "y", budgetPrice: "-" }));
    assert.equal(amounts.amount, 0);
    assert.equal(amounts.fiPrice, 0);
    assert.equal(amounts.totalBudgetPrice, 0);
  });
});

describe("what is refused", () => {
  it("names every required box left blank", () => {
    const { problems } = check(newBoqAddText());
    assert.deepEqual(problems, {
      scope1: "Scope 1 is required.",
      scope2: "Scope 2 is required.",
      boqSlNo: "BOQ SL No is required.",
      description: "Description is required.",
      unit: "Unit is required.",
      qty: "QTY is required.",
    });
  });

  it("follows Field Control: its names, what it requires and what it hides", () => {
    const settings = {
      scope1: { visible: false },
      scope2: { required: false },
      site: { required: true, label: "Work site" },
    };
    const { problems } = check(filled({ scope1: "", scope2: "", site: " " }), { settings });
    assert.deepEqual(problems, { site: "Work site is required." });
  });

  it("refuses a number it cannot read instead of storing 0", () => {
    const { problems } = check(filled({ qty: "ten", unitRate: "12-5", totalAmount: "abc" }));
    assert.deepEqual(Object.keys(problems), ["qty", "unitRate", "totalAmount"]);
  });

  it("refuses no quantity, less than zero and more than a hundred per cent", () => {
    assert.ok(check(filled({ qty: "0" })).problems.qty);
    assert.ok(check(filled({ qty: "-2" })).problems.qty);
    assert.ok(check(filled({ unitRate: "-1" })).problems.unitRate);
    assert.ok(check(filled({ budgetPrice: "-1" })).problems.budgetPrice);
    assert.ok(check(filled({ fiPercentage: "100.5" })).problems.fiPercentage);
    assert.deepEqual(check(filled({ fiPercentage: "100", unitRate: "0" })).problems, {});
  });

  it("refuses an end before its start and a year typed with two digits", () => {
    assert.ok(check(filled({ startDate: "2026-12-02", endDate: "2026-12-01" })).problems.endDate);
    assert.deepEqual(check(filled({ startDate: "2026-12-01", endDate: "2026-12-01" })).problems, {});
    assert.ok(check(filled({ startDate: "0026-12-01", endDate: "2026-12-31" })).problems.startDate);
  });

  it("allows one date alone, as before, and says what Costing will ask", () => {
    const start = check(filled({ startDate: "2026-12-01" }));
    assert.deepEqual(start.problems, {});
    assert.ok(start.notes.endDate);
    assert.ok(check(filled({ endDate: "2026-12-01" })).notes.startDate);
    assert.deepEqual(check(filled()).notes, {});
  });
});

describe("lines the BOQ holds already", () => {
  const held = boqHeldLines([
    { "Scope 1": "Substation", "Scope 2": "Supply", "BOQ SL No": "14.1", "ERP SL NO": "E-1", Description: "Old panel", Unit: "Nos" },
    { "Scope 1": "Substation", "Scope 2": "supply ", "SL. No.": 14.2, Description: "", Unit: "nos" },
    { "Scope 1": "Line", "Scope 2": "Civil", "ERP SL NO": "", Unit: "Cum" },
  ]);

  it("are recognised whatever the casing, the spacing or the serial's heading", () => {
    const clash = check(filled({ scope2: " SUPPLY" }), { held }).problems.boqSlNo;
    assert.match(clash, /Already in the BOQ/);
    assert.match(clash, /Old panel/);
    assert.match(check(filled({ boqSlNo: "14.2" }), { held }).problems.boqSlNo, /no description/);
    assert.equal(check(filled({ boqSlNo: "14.3" }), { held }).problems.boqSlNo, undefined);
    assert.equal(check(filled({ scope1: "Line" }), { held }).problems.boqSlNo, undefined);
  });

  it("are recognised past characters nobody can see", () => {
    assert.ok(check(filled({ scope1: "Sub\u200Bstation", scope2: "Supply\u00A0" }), { held }).problems.boqSlNo);
  });

  it("do not clash with a line that has no serial", () => {
    assert.equal(held.serials.size, 2);
    assert.equal(held.erpNumbers.size, 1);
  });

  it("only mention an ERP number used twice", () => {
    const { problems, notes } = check(filled({ boqSlNo: "15", erpSlNo: "e-1" }), { held });
    assert.deepEqual(problems, {});
    assert.match(notes.erpSlNo, /Old panel/);
  });

  it("offer their own spellings once each, in order", () => {
    assert.deepEqual(held.choices.unit, ["Cum", "Nos"]);
    assert.deepEqual(held.choices.scope1, ["Line", "Substation"]);
    assert.deepEqual(held.choices.scope2, ["Civil", "Supply"]);
    assert.deepEqual(held.choices.site, []);
  });
});

describe("lines on the list", () => {
  const first = lineOf("a", filled({ erpSlNo: "E-1" }));

  it("cannot be added twice", () => {
    assert.ok(check(filled(), { others: [first] }).problems.boqSlNo);
    assert.equal(check(filled({ boqSlNo: "14.2" }), { others: [first] }).problems.boqSlNo, undefined);
    assert.match(check(filled({ boqSlNo: "14.2", erpSlNo: "E-1" }), { others: [first] }).notes.erpSlNo, /33 kV panel/);
  });

  it("carry the name the BOQ would know them by", () => {
    const held = boqHeldLines([first.data]);
    assert.ok(held.serials.has(boqSerialKey(first.data)));
  });

  it("add up, with a quantity only while the unit is one", () => {
    const second = lineOf("b", filled({ boqSlNo: "14.2", qty: "2.5", unit: "nos", unitRate: "4", budgetPrice: "2" }));
    const third = lineOf("c", filled({ boqSlNo: "14.3", qty: "7", unit: "Cum" }));
    assert.deepEqual(boqAddTotals([first, second]), {
      amount: 10,
      budget: 5,
      quantity: { value: 12.5, unit: "Nos" },
    });
    assert.equal(boqAddTotals([first, second, third]).quantity, null);
    assert.deepEqual(boqAddTotals([]), { amount: 0, budget: 0, quantity: null });
  });

  it("have headings that differ, even where Settings gives two boxes one name", () => {
    assert.equal(boqAddHeadings(setting()).qty, "QTY");
    const headings = boqAddHeadings(setting({ unitRate: { label: "Rate" }, budgetPrice: { label: "Rate" } }));
    assert.equal(headings.unitRate, "Rate");
    assert.equal(headings.budgetPrice, "Rate (Budget Price)");
    assert.equal(new Set(Object.values(headings)).size, BOQ_ADD_KEYS.length);
  });
});
