import assert from "node:assert/strict";
import test from "node:test";

import { PM_FORM_KEYS, PM_FORM_REGISTRY } from "../src/lib/project-management-field-registry.ts";
import {
  applyFieldChanges,
  changedFields,
  describeFieldChange,
  fieldChangesForLog,
  fieldControlPatch,
  isFieldListed,
  isStandard,
  missingFieldText,
  movedFields,
  readFieldControl,
  withEdit,
  withFormReset,
} from "../src/lib/project-management-settings-fields.ts";
import { SUPPLY_COUNTERPARTY_LABEL, SUPPLY_META_FIELDS } from "../src/lib/project-management-supply-register.ts";

const fieldOf = (form, key) => PM_FORM_REGISTRY[form].fields.find((field) => field.key === key);
const stored = {
  boqAdd: {
    site: { visible: false, required: false, label: "Work site" },
    boqSlNo: { visible: false, required: false, label: "Item No" },
    unit: { label: "  " },
  },
  updatedAt: "whenever",
};

test("what is not stored is standard, and a locked field keeps everything but its name", () => {
  const values = readFieldControl(stored);
  assert.deepEqual(values.boqAdd.site, { visible: false, required: false, label: "Work site" });
  assert.deepEqual(values.boqAdd.boqSlNo, { visible: true, required: true, label: "Item No" });
  assert.deepEqual(values.boqAdd.unit, { visible: true, required: true, label: "Unit" });
  assert.deepEqual(values.clientMaster.pinCode, { visible: true, required: false, label: "PIN Code" });
  const standard = readFieldControl(undefined);
  for (const form of PM_FORM_KEYS) {
    for (const field of PM_FORM_REGISTRY[form].fields) assert.ok(isStandard(field, standard[form][field.key]));
  }
});

test("an edit that ends where it began is no change", () => {
  const saved = readFieldControl(stored);
  let edits = withEdit({}, "boqAdd", "qty", { label: "Quantity" });
  assert.equal(changedFields(saved, edits).length, 1);
  edits = withEdit(edits, "boqAdd", "qty", { label: " QTY " });
  assert.deepEqual(changedFields(saved, edits), []);
  // A blank name means the standard one.
  assert.deepEqual(changedFields(saved, withEdit({}, "boqAdd", "qty", { label: "" })), []);
  assert.equal(changedFields(saved, withEdit({}, "boqAdd", "site", { label: "" }))[0].after.label, "Site");
  // Nothing can unlock a locked field.
  assert.deepEqual(changedFields(saved, withEdit({}, "boqAdd", "qty", { visible: false, required: false })), []);
});

test("only the changed fields are written, each whole", () => {
  const saved = readFieldControl(stored);
  let edits = withEdit({}, "clientMaster", "gstin", { required: true });
  edits = withEdit(edits, "indentNew", "remarks", { visible: false, required: false });
  const changes = changedFields(saved, edits);
  assert.deepEqual(fieldControlPatch(changes), {
    indentNew: { remarks: { visible: false, required: false, label: "Remarks" } },
    clientMaster: { gstin: { visible: true, required: true, label: "GSTIN" } },
  });
  assert.deepEqual(fieldChangesForLog(changes), {
    "indentNew.remarks.visible": { from: true, to: false },
    "clientMaster.gstin.required": { from: false, to: true },
  });
  const after = applyFieldChanges(saved, changes);
  assert.equal(after.clientMaster.gstin.required, true);
  assert.deepEqual(after.boqAdd, saved.boqAdd);
  assert.deepEqual(changedFields(after, edits), []);
});

test("a field somebody else changed meanwhile is found, their other changes are not in the way", () => {
  const saved = readFieldControl(stored);
  const changes = changedFields(saved, withEdit({}, "clientMaster", "gstin", { required: true }));
  assert.deepEqual(movedFields(changes, readFieldControl({ boqAdd: { site: { visible: true } } })), []);
  const now = readFieldControl({ clientMaster: { gstin: { visible: false } } });
  assert.deepEqual(movedFields(changes, now).map((change) => change.field.key), ["gstin"]);
});

test("a form goes back to standard, whatever was saved or typed", () => {
  const saved = readFieldControl(stored);
  const edits = withFormReset(withEdit({}, "boqAdd", "qty", { label: "X" }), saved, "boqAdd");
  const after = applyFieldChanges(saved, changedFields(saved, edits));
  for (const field of PM_FORM_REGISTRY.boqAdd.fields) assert.ok(isStandard(field, after.boqAdd[field.key]), field.key);
  assert.deepEqual(changedFields(saved, edits).map((change) => change.field.key), ["site", "boqSlNo"]);
});

test("a change is said in words", () => {
  const plain = { visible: true, required: false, label: "Site" };
  assert.equal(describeFieldChange({ before: plain, after: { ...plain, visible: false } }), "hidden");
  assert.equal(describeFieldChange({ before: { ...plain, required: true }, after: { ...plain, visible: false } }), "hidden");
  assert.equal(describeFieldChange({ before: plain, after: { ...plain, required: true, label: "Place" } }), "required, called “Place”");
  assert.equal(describeFieldChange({ before: { ...plain, visible: false }, after: plain }), "shown");
});

test("the list is narrowed by words and by what is set", () => {
  const saved = readFieldControl(stored);
  const listed = (form, key, search, view = "all") =>
    isFieldListed(form, fieldOf(form, key), saved[form][key], { search, view });
  assert.equal(listed("boqAdd", "site", "work boq"), true);
  assert.equal(listed("boqAdd", "site", "site"), true);
  assert.equal(listed("boqAdd", "qty", "site"), false);
  assert.equal(listed("boqAdd", "site", "", "hidden"), true);
  assert.equal(listed("boqAdd", "site", "", "required"), false);
  assert.equal(listed("boqAdd", "qty", "", "required"), true);
  assert.equal(listed("boqAdd", "boqSlNo", "", "changed"), true);
  assert.equal(listed("boqAdd", "qty", "", "changed"), false);
});

test("the supply forms are listed with exactly the fields they have", () => {
  for (const [stage, form] of Object.entries({ mdcc: "mdccNew", di: "diNew", grn: "grnNew", mvac: "mvacNew" })) {
    const extra = PM_FORM_REGISTRY[form].fields.filter(({ key }) => !["vendorId", "docDate", "remarks"].includes(key));
    assert.deepEqual(
      extra.map(({ key, defaultLabel }) => [key, defaultLabel]),
      [["counterparty", SUPPLY_COUNTERPARTY_LABEL[stage]], ...SUPPLY_META_FIELDS[stage].map(({ key, label }) => [key, label])],
    );
  }
});

test("a field that must be filled in says so by its own name, and only while it shows", () => {
  const setting = { visible: true, required: true, label: "Transporter" };
  assert.equal(missingFieldText(setting, "  "), "Transporter must be filled in.");
  assert.equal(missingFieldText(setting, "Sample Carriers"), "");
  assert.equal(missingFieldText({ ...setting, required: false }, ""), "");
  // Nobody can fill in what is not on the form.
  assert.equal(missingFieldText({ ...setting, visible: false }, ""), "");
});

test("the survey form can be set up, and MVAC offers no switch for a field it does not have", () => {
  assert.equal(PM_FORM_KEYS.includes("surveyRecord"), true);
  assert.deepEqual(
    PM_FORM_REGISTRY.surveyRecord.fields.map((field) => field.key),
    ["quantity", "photos", "location", "remarks"],
  );
  // Without its quantity a survey is nothing; the rest is the company's choice, and optional until it is made.
  const standard = readFieldControl(undefined).surveyRecord;
  assert.deepEqual([standard.quantity.visible, standard.quantity.required], [true, true]);
  for (const key of ["photos", "location", "remarks"]) assert.equal(standard[key].required, false);
  const values = readFieldControl({
    surveyRecord: { quantity: { visible: false, required: false }, photos: { visible: true, required: true } },
  }).surveyRecord;
  assert.deepEqual([values.quantity.visible, values.quantity.required], [true, true]);
  assert.equal(values.photos.required, true);
  assert.equal(fieldOf("mvacNew", "vendorId"), undefined);
});
