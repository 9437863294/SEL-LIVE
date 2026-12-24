import assert from "node:assert/strict";
import test from "node:test";

import {
  ANY,
  BLANK,
  DEFAULT_PROJECT_SORT,
  NO_PROJECT_FILTERS,
  activeProjectFilters,
  buildProjectRows,
  contractTotal,
  countByLifecycle,
  excelDay,
  filterProjectRows,
  isPastEnd,
  isWorthOffering,
  localToday,
  projectDate,
  projectExport,
  projectFilterChoices,
  sortProjectRows,
} from "../src/lib/project-management-projects-register.ts";

const projects = [
  {
    id: "a",
    projectName: "765 kV Line",
    projectCode: "SEL/2",
    projectType: "EPC",
    globalProjectId: "g1",
    globalProjectName: "Stored name",
    scopes: ["Civil", "Supply"],
    projectManagerName: "Asha",
    startDate: "2026-04-01",
    endDate: "2027-03-31",
    status: "Active",
    lifecycle: "Active",
  },
  { id: "b", projectName: "Solar Park", globalProjectId: "g2", status: "Inactive", lifecycle: "On Hold", endDate: "2026-01-31" },
  // An old record: no name, no lifecycle, mapped to a project that is gone.
  { id: "c", globalProjectId: "gone", globalProjectName: "Old Substation", globalProjectSite: "Pune", status: "Active" },
];
const globals = new Map([
  ["g1", { projectName: "PGCIL 765 kV", clientName: "PGCIL", contractValue: 14900000, location: "Raipur", siteCode: "RPR" }],
  ["g2", { projectName: "NTPC Solar", clientName: "NTPC", contractValue: "2500000.5" }],
]);
const rows = buildProjectRows(projects, globals);

test("a row joins the record with its global project, and survives a record with gaps", () => {
  assert.equal(rows[0].client, "PGCIL");
  assert.equal(rows[0].globalName, "PGCIL 765 kV");
  assert.equal(rows[0].opens, true);
  assert.equal(rows[1].opens, false);
  assert.equal(rows[1].contractValue, 2500000.5);
  assert.deepEqual(
    [rows[2].name, rows[2].lifecycle, rows[2].global, rows[2].globalName, rows[2].location],
    ["Unnamed project", "Active", "missing", "Old Substation", "Pune"],
  );
});

test("global projects that were not read are not reported as gone or empty", () => {
  const [row] = buildProjectRows(projects, null);
  assert.equal(row.global, "unread");
  assert.equal(row.globalName, "Stored name");
  const [exported] = projectExport([row]).rows;
  assert.equal(exported.client, "Not loaded");
  assert.equal(exported.contractValue, "Not loaded");
});

test("filters combine, search takes the words in any order, and blanks can be asked for", () => {
  const names = (filters) => filterProjectRows(rows, { ...NO_PROJECT_FILTERS, ...filters }).map((row) => row.id);
  assert.deepEqual(names({}), ["a", "b", "c"]);
  assert.deepEqual(names({ search: "raipur 765" }), ["a"]);
  assert.deepEqual(names({ search: "ntpc", lifecycle: "Active" }), []);
  assert.deepEqual(names({ scope: "Supply" }), ["a"]);
  assert.deepEqual(names({ scope: BLANK }), ["b", "c"]);
  assert.deepEqual(names({ manager: BLANK }), ["b", "c"]);
  assert.equal(activeProjectFilters({ ...NO_PROJECT_FILTERS, search: "x", type: "EPC" }), 1);
});

test("a status count is what a click on it would show", () => {
  const counts = countByLifecycle(rows, { ...NO_PROJECT_FILTERS, lifecycle: "On Hold", search: "pgcil" });
  assert.equal(counts.get("Active"), 1);
  assert.equal(counts.get("On Hold"), 0);
  assert.equal(counts.get("Closed"), 0);
});

test("a filter is offered only when it can narrow the list", () => {
  const offered = projectFilterChoices(rows);
  assert.deepEqual(offered.client, { values: ["NTPC", "PGCIL"], hasBlank: true });
  assert.equal(isWorthOffering(offered.type), true);
  assert.equal(isWorthOffering({ values: ["EPC"], hasBlank: false }), false);
  assert.equal(isWorthOffering({ values: [], hasBlank: true }), false);
});

test("sorting keeps blanks last both ways and never changes the list it was given", () => {
  const order = (field, direction) => sortProjectRows(rows, { field, direction }).map((row) => row.id);
  assert.deepEqual(order("contractValue", "desc"), ["a", "b", "c"]);
  assert.deepEqual(order("contractValue", "asc"), ["b", "a", "c"]);
  assert.deepEqual(order("endDate", "asc"), ["b", "a", "c"]);
  assert.deepEqual(order(DEFAULT_PROJECT_SORT.field, "asc"), ["a", "b", "c"]);
  assert.deepEqual(rows.map((row) => row.id), ["a", "b", "c"]);
});

test("the contract total counts what is recorded and says how many are not", () => {
  assert.deepEqual(contractTotal(rows), { total: 17400000.5, without: 1 });
  assert.deepEqual(contractTotal([]), { total: 0, without: 0 });
});

test("dates are the day that was typed, on screen and in Excel", () => {
  assert.equal(projectDate("2026-04-01"), "01 Apr 2026");
  assert.equal(projectDate(""), "");
  assert.equal(projectDate("soon"), "soon");
  assert.equal(excelDay("2026-04-01").toISOString(), "2026-04-01T00:00:00.000Z");
  assert.equal(excelDay(""), "");
  assert.equal(localToday(new Date(2026, 11, 3, 1, 0)), "2026-12-03");
});

test("past its end means still running after the end date", () => {
  assert.equal(isPastEnd(rows[1], "2026-12-23"), true);
  assert.equal(isPastEnd(rows[1], "2026-01-31"), false);
  assert.equal(isPastEnd({ endDate: "2026-01-31", lifecycle: "Completed" }, "2026-12-23"), false);
  assert.equal(isPastEnd({ endDate: "", lifecycle: "Active" }, "2026-12-23"), false);
});

test("the export has a column for every value and a value for every column", () => {
  const { columns, rows: exported } = projectExport(rows);
  for (const row of exported) assert.deepEqual(Object.keys(row).sort(), columns.map((column) => column.key).sort());
  assert.equal(exported[0].scopes, "Civil, Supply");
  assert.equal(exported[2].contractValue, null);
  assert.equal(ANY, "all");
});
