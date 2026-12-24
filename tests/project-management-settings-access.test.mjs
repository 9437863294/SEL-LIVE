import assert from "node:assert/strict";
import test from "node:test";

import { pmAccessCatalogue, validatePmAccessEntries } from "../src/lib/project-management-access.ts";
import {
  NO_ACCESS_FILTERS,
  accessChanges,
  accessExport,
  accessProblems,
  activeAccessFilters,
  asSavedEntries,
  buildAccessRows,
  filterAccessRows,
  inheritedLines,
  namesLine,
  sortAccessRows,
  unusedRights,
  withoutRights,
} from "../src/lib/project-management-settings-access.ts";

const BOQ = "Project Management.BOQ";
const DPR = "Project Management.DPR";
const SITE = "Project Management.Site Progress";
const CLIENTS = "Project Management.Clients";
const catalogue = pmAccessCatalogue();
const names = new Map([
  ["p1", "Jodhpur Line"],
  ["p2", "Barmer Line"],
  ["p3", "Phalodi Substation"],
]);
const all = (permissions) => ({ id: "all", scope: "all", projectIds: [], permissions });
const on = (projectIds, permissions, id = "projects-1") => ({ id, scope: "projects", projectIds, permissions });
const person = (userId, name, extra = {}) => ({
  userId,
  name,
  email: `${userId}@example.com`,
  designation: "",
  department: "",
  status: "Active",
  entries: [],
  inherited: [],
  ...extra,
});
const asha = person("asha", "Asha", { employeeNo: "E10", designation: "Site Engineer", entries: [on(["p1", "p2"], { [BOQ]: ["View"] })] });
const bala = person("bala", "Bala", { employeeNo: "E9", entries: [all({ [BOQ]: ["Edit", "View"], [DPR]: ["View"] })] });
const chitra = person("chitra", "Chitra", {
  status: "Inactive",
  inherited: [
    { resource: BOQ, action: "View", sources: ["Role: Planner"] },
    { resource: BOQ, action: "Edit", sources: ["Role: Planner"] },
    { resource: DPR, action: "View", projectId: "p3", sources: ["Project: Phalodi"] },
  ],
});
const dev = person("dev", "Dev");
const rows = buildAccessRows([asha, bala, chitra, dev], names);
const listed = (filters) => filterAccessRows(rows, { ...NO_ACCESS_FILTERS, ...filters }).map((row) => row.id);

test("a row says how many rights, and where", () => {
  assert.deepEqual(
    rows.map(({ id, code, given, where, inherited }) => [id, code, given, where, inherited]),
    [
      ["asha", "E10", 1, "Barmer Line · Jodhpur Line", 0],
      ["bala", "E9", 3, "All projects", 0],
      ["chitra", "", 0, "", 3],
      ["dev", "", 0, "", 0],
    ],
  );
  assert.equal(buildAccessRows([person("x", "X", { entries: [on(["gone"], { [BOQ]: ["View"] })] })], names)[0].where, "Project not in this module");
  assert.equal(namesLine(["a", "b", "c", "d"], 3), "a · b and 2 more");
});

test("the list is narrowed to who can get in, on one project or anywhere", () => {
  assert.deepEqual(listed({}), ["asha", "bala", "chitra"]);
  assert.deepEqual(listed({ access: "without" }), ["dev"]);
  assert.deepEqual(listed({ access: "everyone" }), ["asha", "bala", "chitra", "dev"]);
  assert.deepEqual(listed({ projectId: "p3" }), ["bala", "chitra"]);
  assert.deepEqual(listed({ projectId: "p3", access: "without" }), ["asha", "dev"]);
  assert.deepEqual(listed({ status: "Inactive" }), ["chitra"]);
  assert.deepEqual(listed({ search: "engineer e10" }), ["asha"]);
  assert.equal(activeAccessFilters(NO_ACCESS_FILTERS), 0);
  assert.equal(activeAccessFilters({ ...NO_ACCESS_FILTERS, access: "everyone", status: "Active" }), 2);
});

test("the list is sorted by number as numbers, and by name within", () => {
  const ids = (field, direction) => sortAccessRows(rows, { field, direction }).map((row) => row.id);
  assert.deepEqual(ids("given", "desc"), ["bala", "asha", "chitra", "dev"]);
  assert.deepEqual(ids("name", "desc"), ["dev", "chitra", "bala", "asha"]);
  assert.deepEqual(ids("code", "asc").slice(0, 2), ["bala", "asha"]);
});

test("the Excel file has one line per person, place and screen", () => {
  const { rows: lines, columns } = accessExport(rows, { catalogue, names, projectId: "all" });
  const brief = lines.map(({ name, place, screen, rights, from }) => [name, place, screen, rights, from]);
  assert.deepEqual(brief, [
    ["Asha", "Barmer Line", "BOQ", "View", "Settings › Access"],
    ["Asha", "Jodhpur Line", "BOQ", "View", "Settings › Access"],
    ["Bala", "All projects", "BOQ", "View, Edit", "Settings › Access"],
    ["Bala", "All projects", "Daily Progress (DPR)", "View", "Settings › Access"],
    ["Chitra", "All projects", "BOQ", "View, Edit", "Role: Planner"],
    ["Chitra", "Phalodi Substation", "Daily Progress (DPR)", "View", "Project: Phalodi"],
    ["Dev", undefined, undefined, "None", undefined],
  ]);
  for (const line of lines) for (const key of Object.keys(line)) assert.ok(columns.some((column) => column.key === key), key);
  // One project: what reaches it, from all projects as well.
  const onP1 = accessExport(rows.slice(0, 2), { catalogue, names, projectId: "p1" }).rows;
  assert.deepEqual(onP1.map((line) => [line.name, line.place]), [
    ["Asha", "Jodhpur Line"],
    ["Bala", "All projects"],
    ["Bala", "All projects"],
  ]);
});

test("rights from roles are listed by screen, place and source", () => {
  const two = person("two", "Two", {
    inherited: [
      { resource: DPR, action: "Edit", sources: ["Role: Planner"] },
      { resource: DPR, action: "View", sources: ["Role: Planner"] },
      { resource: DPR, action: "Export", sources: ["Department: Civil"] },
      { resource: BOQ, action: "View", projectId: "p1", sources: ["Project: Jodhpur"] },
    ],
  });
  const lines = inheritedLines(two, { catalogue, names });
  assert.deepEqual(lines.map(({ place, screen, rights, from }) => [place, screen, rights, from]), [
    ["All projects", "Daily Progress (DPR)", "View, Edit", "Role: Planner"],
    ["All projects", "Daily Progress (DPR)", "Export", "Department: Civil"],
    ["Jodhpur Line", "BOQ", "View", "Project: Jodhpur"],
  ]);
  assert.equal(new Set(lines.map((line) => line.id)).size, 3);
});

test("a right the module dropped is found, and once it is removed the entry can be saved", () => {
  const entry = on(["p1"], { [SITE]: ["Review", "View"], "Project Management.Old Screen": ["View"] });
  assert.ok(validatePmAccessEntries([entry]).length > 0);
  const gone = unusedRights(entry, catalogue);
  assert.deepEqual(gone.map(({ screen, action }) => [screen, action]), [["Site Progress", "Review"], ["Old Screen", "View"]]);
  assert.deepEqual(accessProblems([entry], catalogue).map((problem) => problem.part), ["unused"]);
  const permissions = withoutRights(entry.permissions, gone);
  assert.deepEqual(permissions, { [SITE]: ["View"] });
  assert.deepEqual(validatePmAccessEntries([{ ...entry, permissions }]), []);
  assert.deepEqual(accessProblems([{ ...entry, permissions }], catalogue), []);
});

test("what stands in the way of saving is said for the entry it is about", () => {
  const problems = accessProblems([all({}), on([], { [BOQ]: ["View"] }), on(["p1"], { [CLIENTS]: ["View"] }, "new-1")], catalogue);
  assert.deepEqual(problems.map(({ entryId, part }) => [entryId, part]), [
    ["all", "rights"],
    ["projects-1", "projects"],
    ["new-1", "rights"],
  ]);
});

test("a change is listed by place and screen, alike projects together", () => {
  const before = [on(["p1", "p2"], { [BOQ]: ["View", "Edit"] })];
  const after = [all({ [DPR]: ["View"] }), on(["p1", "p2", "p3"], { [BOQ]: ["View"] })];
  assert.deepEqual(accessChanges(before, after, { catalogue, names }), [
    { where: "All projects", screens: [{ resource: DPR, label: "Daily Progress (DPR)", added: ["View"], removed: [] }] },
    { where: "Barmer Line · Jodhpur Line", screens: [{ resource: BOQ, label: "BOQ", added: [], removed: ["Edit"] }] },
    { where: "Phalodi Substation", screens: [{ resource: BOQ, label: "BOQ", added: ["View"], removed: [] }] },
  ]);
  assert.deepEqual(accessChanges(before, before, { catalogue, names }), []);
  // The rights stand in the page's own order, not the alphabet's.
  const [everything] = accessChanges([], [all({ [BOQ]: ["Delete", "Edit", "View"] })], { catalogue, names });
  assert.deepEqual(everything.screens[0].added, ["View", "Edit", "Delete"]);
});

test("saved entries read back the way the server reads them", () => {
  const typed = [
    on(["p2"], { [BOQ]: ["View"] }, "new-2"),
    on(["p1"], { [BOQ]: ["View"] }, "new-1"),
    { ...all({ [DPR]: ["View", "Edit"] }), id: "new-3" },
  ];
  assert.deepEqual(asSavedEntries(typed), [
    { id: "all", scope: "all", projectIds: [], permissions: { [DPR]: ["Edit", "View"] } },
    { id: "projects-1", scope: "projects", projectIds: ["p1", "p2"], permissions: { [BOQ]: ["View"] } },
  ]);
  assert.deepEqual(asSavedEntries([]), []);
});
