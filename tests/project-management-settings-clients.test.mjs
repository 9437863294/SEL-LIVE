import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_CLIENT_SORT,
  EMPTY_CLIENT_FORM,
  NO_CLIENT_FILTERS,
  buildClientRows,
  clientChanges,
  clientColumns,
  clientForLog,
  clientExport,
  clientFormNotes,
  clientFormProblems,
  clientToForm,
  clientWithSameGstin,
  filterClientRows,
  firstClientProblem,
  isClientFormChanged,
  isNewGstin,
  newClientRecord,
  sortClientRows,
} from "../src/lib/project-management-settings-clients.ts";
import { diffRecords } from "../src/lib/audit/audit-diff.ts";
import { gstinCheckChar } from "../src/lib/statutory.ts";

const gstinFor = (first14) => first14 + gstinCheckChar(first14);
const ODISHA = gstinFor("21ABCDE1234F1Z");
const DELHI = gstinFor("07ABCDE1234F1Z");

const stored = {
  id: "a",
  name: "Power Grid",
  gstin: ODISHA,
  pan: "ABCDE1234F",
  addresses: ["Bhubaneswar", "Second office"],
  contacts: [
    { id: "c1", type: "Billing", name: "Asha Rao", title: "DGM", mobile: "9876543210", email: "asha@example.com" },
    { id: "c2", type: "Other", name: "Kept", title: "", mobile: "", email: "" },
  ],
  paymentTermsDays: 45,
  retentionPct: 5,
  status: "Active",
};
const other = { id: "b", name: "NTPC", gstin: "", status: "Inactive" };
const settings = (overrides = {}) => (key) => ({ label: key, visible: true, required: false, ...overrides[key] });
const check = (values, options = {}) =>
  clientFormProblems({
    form: { ...EMPTY_CLIENT_FORM, name: "New client", ...values },
    editing: null,
    clients: [stored, other],
    setting: settings(),
    ...options,
  });
const edit = (values, options = {}, client = stored) =>
  clientFormProblems({
    form: { ...clientToForm(client), ...values },
    editing: client,
    clients: [stored, other, client],
    setting: settings(),
    ...options,
  });

test("a name is all a client needs, and a name can be used once", () => {
  assert.deepEqual(check({}), {});
  assert.match(check({ name: "  " }).name, /name/);
  assert.match(check({ name: " power   GRID " }).name, /already exists/);
  assert.deepEqual(edit({}), {});
  assert.match(edit({ name: "ntpc" }).name, /already exists/);
});

test("a client without a name does not break the list or the checks", () => {
  const nameless = { id: "x", status: "Active" };
  assert.equal(buildClientRows([nameless])[0].name, "Unnamed client");
  assert.deepEqual(check({}, { clients: [nameless] }), {});
  assert.match(edit({}, {}, nameless).name, /name/);
});

test("GSTIN, PAN, PIN, phone and email are checked for their shape", () => {
  assert.match(check({ gstin: "21ABC" }).gstin, /15 characters; this has 5/);
  assert.match(check({ gstin: "21ABCDE1234F1ZQ" === ODISHA ? "21ABCDE1234F1ZR" : "21ABCDE1234F1ZQ" }).gstin, /typo/);
  assert.deepEqual(check({ gstin: ODISHA }), {});
  assert.match(check({ pan: "ABCDE12345" }).pan, /10 characters/);
  assert.match(check({ gstin: ODISHA, pan: "ZZZZZ1234F" }).pan, /ABCDE1234F/);
  assert.match(check({ pinCode: "01234" }).pinCode, /6 digits/);
  assert.deepEqual(check({ pinCode: "751012" }), {});
  for (const phone of ["9876543210", "+91 98765 43210", "0674-230 1234", "91 9876543210", "(0674) 2301234", "+971 4 123 4567"]) {
    assert.deepEqual(check({ contactPhone: phone }), {}, phone);
  }
  for (const phone of ["98765", "987654321x", "12345678901234567890", "+0 123 456 7890"]) {
    assert.ok(check({ contactPhone: phone }).contactPhone, phone);
  }
  assert.deepEqual(check({ contactEmail: "a.b@client.co.in" }), {});
  for (const email of ["a@b", "a b@c.com", "a@c.com, b@c.com", "client.com"]) {
    assert.ok(check({ contactEmail: email }).contactEmail, email);
  }
});

test("percentages stay within 0 to 100, days and months are not negative, the LD rate is within its cap", () => {
  assert.match(check({ retentionPct: "101" }).retentionPct, /0 to 100/);
  assert.match(check({ retentionPct: "five" }).retentionPct, /0 to 100/);
  assert.match(check({ paymentTermsDays: "-1" }).paymentTermsDays, /0 or more/);
  assert.match(check({ warrantyMonths: "Infinity" }).warrantyMonths, /0 or more/);
  assert.deepEqual(check({ retentionPct: "0", paymentTermsDays: "45", ldRatePct: "0.5", ldCapPct: "5" }), {});
  assert.match(check({ ldRatePct: "6", ldCapPct: "5" }).ldRatePct, /above the LD cap/);
  assert.match(check({ ldRatePct: "6", ldCapPct: "5" }, { setting: settings({ ldRatePct: { visible: false } }) }).ldCapPct, /above/);
});

test("Field Control makes a field required, and a hidden one never holds up a save", () => {
  const setting = settings({ gstin: { required: true, label: "GST No" }, pan: { required: true, visible: false } });
  assert.deepEqual(check({}, { setting }), { gstin: "GST No is required." });
  assert.deepEqual(check({ gstin: DELHI, pan: "ZZZZZ1234F" }, { setting }), {});
});

test("a value stored before the checks existed is said, not refused", () => {
  const old = { ...stored, id: "old", name: "Old", gstin: "21ABC", pan: "NONE", retentionPct: 120 };
  assert.deepEqual(edit({ paymentTermsDays: "30" }, {}, old), {});
  const notes = clientFormNotes({ form: clientToForm(old), editing: old, clients: [old], setting: settings() });
  assert.match(notes.gstin, /15 characters/);
  assert.match(notes.retentionPct, /0 to 100/);
  // Touch it, and it has to be right.
  assert.match(edit({ gstin: "21ABCD" }, {}, old).gstin, /15 characters/);
});

test("problems come in the order of the form", () => {
  assert.equal(firstClientProblem(check({ ldCapPct: "x", pan: "x" })).field, "pan");
  assert.equal(firstClientProblem({}), null);
});

test("a GSTIN another client has is found whatever its capitals, and only asked about when it is new", () => {
  assert.equal(clientWithSameGstin({ gstin: ODISHA.toLowerCase() }, null, [stored, other]).id, "a");
  assert.equal(clientWithSameGstin({ gstin: ODISHA }, stored, [stored, other]), undefined);
  assert.equal(clientWithSameGstin({ gstin: "" }, null, [stored, other]), undefined);
  assert.equal(isNewGstin({ gstin: ODISHA }, stored), false);
  assert.equal(isNewGstin({ gstin: DELHI }, stored), true);
  assert.equal(isNewGstin({ gstin: "" }, stored), false);
  const notes = (gstin) =>
    clientFormNotes({ form: { ...EMPTY_CLIENT_FORM, gstin }, editing: null, clients: [stored], setting: settings() });
  assert.match(notes(ODISHA).gstin, /Power Grid has this GSTIN too/);
  assert.equal(notes(DELHI).gstin, "Registered in Delhi.");
  assert.deepEqual(notes("21ABC"), {});
});

test("a new client is written as before, with a contact and a PIN code only when given", () => {
  const record = newClientRecord({ ...EMPTY_CLIENT_FORM, name: " A ", gstin: "21 abc", retentionPct: "5" }, "new");
  assert.deepEqual(record, {
    name: "A",
    gstin: "21ABC",
    pan: "",
    addresses: [],
    paymentTermsDays: null,
    retentionPct: 5,
    defaultTdsPct: null,
    warrantyMonths: null,
    ldRatePct: null,
    ldCapPct: null,
    performanceSecurityPct: null,
    inspectionRegime: "",
    status: "Active",
  });
  const full = newClientRecord({ ...EMPTY_CLIENT_FORM, name: "A", pinCode: "751012", contactPhone: "9876543210" }, "new");
  assert.equal(full.pinCode, "751012");
  assert.deepEqual(full.contacts, [{ id: "new", type: "Project", title: "", name: "", mobile: "9876543210", email: "" }]);
});

test("an edit writes only what changed and keeps what the form does not show", () => {
  const form = clientToForm(stored);
  const changes = (values, current = stored) => clientChanges({ form: { ...form, ...values }, opened: stored, current, contactId: "n" });
  assert.deepEqual(changes({}), {});
  assert.equal(isClientFormChanged({ ...form, name: "Power Grid " }, form), false);
  assert.equal(isClientFormChanged({ ...form, status: "Inactive" }, form), true);
  assert.deepEqual(changes({ paymentTermsDays: "", status: "Inactive" }), { paymentTermsDays: null, status: "Inactive" });
  assert.deepEqual(changes({ address: "New place" }), { addresses: ["New place", "Second office"] });
  assert.deepEqual(changes({ address: "" }), { addresses: ["Second office"] });
  const { contacts } = changes({ contactPhone: "0674 2301234" });
  assert.deepEqual(contacts[0], { ...stored.contacts[0], mobile: "0674 2301234" });
  assert.equal(contacts[1].id, "c2");
  // Somebody else added an address meanwhile.
  const meanwhile = { ...stored, addresses: ["Bhubaneswar", "Second office", "Third"] };
  assert.deepEqual(changes({ address: "X" }, meanwhile), { addresses: ["X", "Second office", "Third"] });
  assert.deepEqual(changes({ contactName: "", contactPhone: "", contactEmail: "" }).contacts.map((c) => c.id), ["c2"]);
  // The activity log says what changed about the contact, not only who it is.
  const logged = (values) => diffRecords(clientForLog(stored), clientForLog(changes(values)));
  assert.deepEqual(logged({ contactPhone: "0674 2301234", retentionPct: "7" }), {
    "contact.mobile": { from: "9876543210", to: "0674 2301234" },
    retentionPct: { from: 5, to: 7 },
  });
  assert.deepEqual(logged({}), {});
});

test("the list is searched, filtered, sorted and exported as shown", () => {
  const rows = buildClientRows([stored, other, { id: "c", name: "adani", paymentTermsDays: 30, status: "Active" }]);
  const search = (value) => filterClientRows(rows, { ...NO_CLIENT_FILTERS, search: value }).map((row) => row.id);
  assert.deepEqual(search("grid asha"), ["a"]);
  assert.deepEqual(search("98765"), ["a"]);
  assert.deepEqual(search("nobody"), []);
  assert.deepEqual(filterClientRows(rows, { search: "", status: "Inactive" }).map((row) => row.id), ["b"]);
  assert.deepEqual(sortClientRows(rows, DEFAULT_CLIENT_SORT).map((row) => row.id), ["c", "b", "a"]);
  // Clients without the term go last in both directions.
  assert.deepEqual(sortClientRows(rows, { field: "paymentTermsDays", direction: "desc" }).map((row) => row.id), ["a", "c", "b"]);
  assert.deepEqual(sortClientRows(rows, { field: "paymentTermsDays", direction: "asc" }).map((row) => row.id), ["c", "a", "b"]);

  const columns = clientColumns(rows, (key) => ({ retentionPct: "Kept back", paymentTermsDays: "Terms (Days)" })[key] ?? key);
  assert.deepEqual(
    columns.map((column) => column.key),
    ["gstin", "contactName", "contactPhone", "paymentTermsDays", "retentionPct", "contactEmail", "pan", "address"],
  );
  assert.equal(columns.find((column) => column.key === "retentionPct").header, "Kept back (%)");
  assert.equal(columns.find((column) => column.key === "paymentTermsDays").header, "Terms (Days)");
  const sheet = clientExport(rows, columns, "Client");
  assert.equal(sheet.columns.length, columns.length + 2);
  assert.equal(sheet.rows[0].paymentTermsDays, 45);
  assert.equal(sheet.rows[1].paymentTermsDays, null);
});
