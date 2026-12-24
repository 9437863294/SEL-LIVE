import assert from "node:assert/strict";
import test from "node:test";

import {
  UNLINKED_CLIENT,
  amountText,
  changedProjectFields,
  companyChanges,
  companyDetails,
  companyRecord,
  emptyMappingForm,
  firstProjectProblem,
  isProjectFormChanged,
  lifecycleChoices,
  mappingToForm,
  onCompanyProject,
  projectDays,
  projectFormProblems,
  projectRecord,
  projectWithSameCode,
  readAmount,
} from "../src/lib/project-management-project-form.ts";

const stored = {
  id: "a",
  projectName: "765 kV Line",
  projectCode: "SEL/1",
  globalProjectId: "g1",
  globalProjectName: "PGCIL Line",
  globalProjectSite: "Raipur",
  description: "",
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  status: "Active",
  lifecycle: "Active",
  scopes: ["Civil"],
  projectManagerId: "u-left",
  projectManagerName: "Asha Rao",
  siteInChargeId: "",
  siteInChargeName: "",
  team: { civil: ["u1", "u2"] },
};
const other = { id: "b", projectName: "Solar Park", projectCode: "SEL/2", globalProjectId: "g2", globalProjectName: "NTPC", status: "Active" };
const settings = (overrides = {}) => (key) => ({ label: key, visible: true, required: false, ...overrides[key] });
const check = (form, options = {}) =>
  projectFormProblems({
    form,
    editing: null,
    mappings: [stored, other],
    knownGlobalIds: new Set(["g1", "g2", "g3"]),
    setting: settings(),
    ...options,
  });
const fresh = (values) => ({ ...emptyMappingForm, projectName: "New one", globalProjectId: "g3", ...values });

test("a name and a global project are all a new project needs", () => {
  assert.deepEqual(check(fresh({})), {});
  assert.deepEqual(Object.keys(check(emptyMappingForm)), ["projectName", "globalProjectId"]);
  assert.equal(firstProjectProblem(check(emptyMappingForm)).field, "projectName");
  assert.equal(firstProjectProblem({}), null);
});

test("a name is taken whatever its capitals and spacing, and a record without a name is no match", () => {
  assert.match(check(fresh({ projectName: " 765  KV line " })).projectName, /already exists/);
  assert.deepEqual(check(fresh({}), { mappings: [{ id: "x", globalProjectId: "g9" }] }), {});
});

test("a global project is mapped once, and one that is gone can stay but not be chosen", () => {
  assert.match(check(fresh({ globalProjectId: "g2" })).globalProjectId, /Already mapped as "Solar Park"/);
  assert.match(check(fresh({ globalProjectId: "gone" })).globalProjectId, /no longer exists/);
  const orphan = { ...stored, globalProjectId: "gone" };
  assert.deepEqual(check(mappingToForm(orphan), { editing: orphan, mappings: [orphan, other] }), {});
  // Not read is not gone.
  assert.deepEqual(check(fresh({ globalProjectId: "gone" }), { knownGlobalIds: null }), {});
});

test("dates come in pairs and in order, unless Field Control hides one of them", () => {
  assert.match(check(fresh({ startDate: "2026-04-01" })).endDate, /both/);
  assert.match(check(fresh({ endDate: "2026-04-01" })).startDate, /both/);
  assert.match(check(fresh({ startDate: "2026-04-02", endDate: "2026-04-01" })).endDate, /before/);
  const hiddenEnd = { setting: settings({ endDate: { visible: false } }) };
  assert.deepEqual(check(fresh({ startDate: "2026-04-01" }), hiddenEnd), {});
  assert.match(check(fresh({ startDate: "2026-04-02", endDate: "2026-04-01" }), hiddenEnd).startDate, /after/);
  const bothHidden = { setting: settings({ startDate: { visible: false }, endDate: { visible: false } }) };
  assert.deepEqual(check(fresh({ startDate: "2026-04-02", endDate: "2026-04-01" }), bothHidden), {});
});

test("Field Control can ask for a field, and never for one it hides", () => {
  const asks = settings({ description: { required: true, label: "Work order summary" } });
  assert.equal(check(fresh({}), { setting: asks }).description, "Work order summary is required.");
  assert.deepEqual(check(fresh({ description: "Line work" }), { setting: asks }), {});
  assert.deepEqual(check(fresh({}), { setting: settings({ description: { required: true, visible: false } }) }), {});
});

test("a status moves only along the allowed steps", () => {
  const editing = { ...stored, lifecycle: "Closed", status: "Inactive" };
  const form = { ...mappingToForm(editing), lifecycle: "Active" };
  assert.match(check(form, { editing }).lifecycle, /Closed to Active/);
  assert.deepEqual(lifecycleChoices(editing), ["Closed", "On Hold"]);
  assert.deepEqual(lifecycleChoices(null), ["Draft", "Review", "Active"]);
  assert.deepEqual(lifecycleChoices({ ...stored, lifecycle: "Paused" }), ["Paused"]);
});

test("a repeated code is pointed out, never the project's own", () => {
  assert.equal(projectWithSameCode({ projectCode: "sel/2" }, stored, [stored, other])?.id, "b");
  assert.equal(projectWithSameCode({ projectCode: "SEL/1" }, stored, [stored, other]), undefined);
  assert.equal(projectWithSameCode({ projectCode: "" }, null, [{ ...other, projectCode: "" }]), undefined);
});

test("somebody whose login is closed keeps their name on the project", () => {
  const record = projectRecord({ form: mappingToForm(stored), editing: stored, globalProject: undefined, names: new Map() });
  assert.equal(record.projectManagerName, "Asha Rao");
  assert.equal(record.globalProjectName, "PGCIL Line");
  assert.equal(record.globalProjectSite, "Raipur");
  const cleared = projectRecord({
    form: { ...mappingToForm(stored), projectManagerId: "" },
    editing: stored,
    globalProject: undefined,
    names: new Map(),
  });
  assert.equal(cleared.projectManagerName, "");
});

test("a save writes only what changed", () => {
  const names = new Map([["u1", "Ravi"]]);
  const globalProject = { projectName: "PGCIL Line", projectSite: "Raipur" };
  const same = projectRecord({ form: mappingToForm(stored), editing: stored, globalProject, names });
  assert.deepEqual(changedProjectFields(same, stored), {});
  const next = projectRecord({
    form: { ...mappingToForm(stored), lifecycle: "On Hold", siteInChargeId: "u1" },
    editing: stored,
    globalProject,
    names,
  });
  assert.deepEqual(changedProjectFields(next, stored), {
    status: "Inactive",
    lifecycle: "On Hold",
    siteInChargeId: "u1",
    siteInChargeName: "Ravi",
  });
});

/* ── The client and the contract value, kept on the company project ── */

const company = { clientId: "c1", clientName: "Power Grid", contractValue: 125000000.5 };

test("an amount is read however it is written, and refused in words", () => {
  for (const [typed, amount] of [
    ["125000000", 125000000],
    ["12,50,00,000.50", 125000000.5],
    [" ₹ 12,50,00,000/- ", 125000000],
    ["Rs. 1250", 1250],
    ["0.5", 0.5],
    [".50", 0.5],
    ["1250.", 1250],
    ["1250.500", 1250.5],
    ["", null],
    [" ₹ ", null],
  ]) {
    assert.deepEqual(readAmount(typed), { amount }, typed);
  }
  for (const [typed, why] of [
    ["0", /more than zero/],
    ["0.00", /more than zero/],
    ["-5", /more than zero/],
    ["12.345", /2 decimals/],
    ["12 crore", /in rupees/],
    ["1e9", /in rupees/],
    ["1.2.3", /in rupees/],
    [".", /in rupees/],
    ["9".repeat(14), /zeros/],
  ]) {
    assert.equal(readAmount(typed).amount, null, typed);
    assert.match(readAmount(typed).problem, why, typed);
  }
});

test("an amount is shown with Indian commas, and the paise only when there are any", () => {
  assert.equal(amountText(125000000), "12,50,00,000");
  assert.equal(amountText(125000000.5), "12,50,00,000.50");
  assert.equal(amountText(null), "");
  assert.equal(readAmount(amountText(125000000.5)).amount, 125000000.5);
});

test("the form shows what the company project holds until something is chosen or typed", () => {
  assert.deepEqual(companyDetails({}, company), { clientId: "c1", contractValue: "12,50,00,000.50" });
  assert.deepEqual(companyDetails({ clientId: "", contractValue: "7" }, company), { clientId: "", contractValue: "7" });
  assert.deepEqual(companyDetails({}, undefined), { clientId: "", contractValue: "" });
  // A name with no client behind it is shown too, so that it can be taken away or replaced.
  assert.equal(companyDetails({}, { clientName: "NTPC" }).clientId, UNLINKED_CLIENT);
  assert.deepEqual(companyDetails({}, { contractValue: "TBD" }), { clientId: "", contractValue: "" });
});

test("another company project comes with its own client and value, never with those of the last one", () => {
  const typed = { ...fresh({ globalProjectId: "g1" }), clientId: "c9", contractValue: "500" };
  const moved = onCompanyProject(typed, "g3");
  assert.equal(moved.globalProjectId, "g3");
  assert.deepEqual(companyDetails(moved, { clientId: "c3", clientName: "NTPC" }), { clientId: "c3", contractValue: "" });
  assert.deepEqual(companyChanges(moved, { clientId: "c3", clientName: "NTPC" }), {});
  // Choosing the same one again loses nothing.
  assert.equal(onCompanyProject(typed, "g1"), typed);
});

test("only what was changed is written on the company project", () => {
  assert.deepEqual(companyChanges({}, company), {});
  assert.deepEqual(companyChanges({ clientId: "c1", contractValue: "₹12,50,00,000.5" }, company), {});
  assert.deepEqual(companyChanges({ clientId: "c2" }, company), { clientId: "c2" });
  assert.deepEqual(companyChanges({ contractValue: "1,500" }, company), { contractValue: 1500 });
  assert.deepEqual(companyChanges({ clientId: "", contractValue: " " }, company), { clientId: "", contractValue: null });
  // Nothing to take away is no change, and neither is a figure nobody can read.
  assert.deepEqual(companyChanges({ clientId: "", contractValue: "" }, {}), {});
  assert.deepEqual(companyChanges({ contractValue: "12 crore" }, company), {});
  assert.deepEqual(companyChanges({ clientId: "" }, { clientName: "NTPC" }), { clientId: "" });
});

test("the client's id and name are written and taken away together, and nothing else is touched", () => {
  assert.deepEqual(companyRecord({ clientId: "c2" }, "NTPC Limited"), { clientId: "c2", clientName: "NTPC Limited" });
  assert.deepEqual(companyRecord({ clientId: "" }, ""), { clientId: null, clientName: null });
  assert.deepEqual(companyRecord({ contractValue: 1500 }, ""), { contractValue: 1500 });
  assert.deepEqual(companyRecord({ contractValue: null }, ""), { contractValue: null });
  assert.deepEqual(companyRecord({}, ""), {});
  // They never reach the module's own record.
  const record = projectRecord({ form: { ...mappingToForm(stored), clientId: "c2", contractValue: "1" }, editing: stored, globalProject: undefined, names: new Map() });
  assert.deepEqual(changedProjectFields(record, stored), {});
});

test("a typed contract value must be right; one stored before that is wrong holds nothing up", () => {
  assert.match(check(fresh({ contractValue: "12 crore" }), { company: {} }).contractValue, /in rupees/);
  assert.match(check(fresh({ contractValue: "0" }), { company }).contractValue, /more than zero/);
  assert.deepEqual(check(fresh({ contractValue: "" }), { company }), {});
  assert.deepEqual(check(fresh({}), { company: { contractValue: 0 } }), {});
  const hidden = { company, setting: settings({ contractValue: { visible: false } }) };
  assert.deepEqual(check(fresh({ contractValue: "12 crore" }), hidden), {});
});

test("Field Control can ask for both, as long as they can be given", () => {
  const asks = settings({
    clientId: { required: true, label: "Customer" },
    contractValue: { required: true, label: "Order value" },
  });
  const blank = { clientId: "Customer is required.", contractValue: "Order value is required." };
  assert.deepEqual(check(fresh({}), { setting: asks, company: {}, hasClients: true }), blank);
  assert.deepEqual(check(fresh({ clientId: "", contractValue: "" }), { setting: asks, company, hasClients: true }), blank);
  assert.deepEqual(check(fresh({}), { setting: asks, company, hasClients: true }), {});
  assert.match(check(fresh({ contractValue: "x" }), { setting: asks, company, hasClients: true }).contractValue, /in rupees/);
  // The clients, or the company project itself, were not read: there is nothing to choose or to write on.
  assert.deepEqual(Object.keys(check(fresh({}), { setting: asks, company: {} })), ["contractValue"]);
  assert.deepEqual(check(fresh({}), { setting: asks, hasClients: true }), {});
  const hidden = settings({ clientId: { required: true, visible: false }, contractValue: { required: true, visible: false } });
  assert.deepEqual(check(fresh({}), { setting: hidden, company: {}, hasClients: true }), {});
  assert.equal(firstProjectProblem({ projectCode: "x", contractValue: "y", clientId: "z" }).field, "clientId");
});

test("a client or a value changed here counts as something to lose", () => {
  const form = mappingToForm(stored);
  assert.equal(isProjectFormChanged({ ...form, clientId: "c2" }, form, company), true);
  assert.equal(isProjectFormChanged({ ...form, clientId: "c1", contractValue: "125000000.5" }, form, company), false);
  assert.equal(isProjectFormChanged({ ...form, contractValue: "" }, form, company), true);
  assert.equal(isProjectFormChanged({ ...form, contractValue: "12 crore" }, form, {}), true);
});

test("changed means something typed would be lost", () => {
  const form = mappingToForm(stored);
  assert.equal(isProjectFormChanged({ ...form }, form), false);
  assert.equal(isProjectFormChanged({ ...form, projectName: "765 kV Line " }, form), false);
  assert.equal(isProjectFormChanged({ ...form, team: { civil: ["u2", "u1"], design: [] } }, form), false);
  assert.equal(isProjectFormChanged({ ...form, team: { civil: ["u2"] } }, form), true);
  assert.equal(isProjectFormChanged({ ...form, projectType: "EPC" }, form), true);
});

test("days count both ends", () => {
  assert.equal(projectDays("2026-04-01", "2026-04-01"), 1);
  assert.equal(projectDays("2026-04-01", "2027-03-31"), 365);
  assert.equal(projectDays("2026-04-02", "2026-04-01"), null);
  assert.equal(projectDays("", "2026-04-01"), null);
});
