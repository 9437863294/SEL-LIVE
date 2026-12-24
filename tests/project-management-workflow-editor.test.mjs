import assert from "node:assert/strict";
import test from "node:test";
import {
  addValueBand,
  approverGap,
  changeWords,
  fillProjects,
  isLimitWrong,
  movesWhatIsWaiting,
  needsComment,
  newStage,
  projectsWithNobody,
  readStages,
  removeValueBand,
  sameStages,
  stageActionNames,
  stagePeople,
  stageProblems,
  stageProjects,
  toStoredStages,
  valueBands,
  withAction,
  withAssignmentWay,
  withCommentRule,
  withPerson,
  withProjectPerson,
  withValueBands,
} from "../src/lib/workflow-editor.ts";

const ORDER = ["Approve", "Reject", "Needs Correction"];
const stage = (over = {}) => ({ ...newStage("1"), name: "Check", assignedTo: ["u1"], ...over });
const everybody = () => true;
const WAYS = ["User-based", "Project-based", "Amount-based"];
const PROJECTS = [
  { id: "p1", name: "Northfield" },
  { id: "p2", name: "Riverside" },
  { id: "p3", name: "Hilltop" },
];

/** The same rule `getAssigneeForStep` applies to a stage assigned by value. */
const askedFor = (step, amount) => {
  for (const condition of step.assignedTo) {
    const { type, amount1, amount2 } = condition;
    const fits =
      (type === "Below" && amount < amount1) ||
      (type === "Between" && amount >= amount1 && amount <= (amount2 ?? Infinity)) ||
      (type === "Above" && amount > amount1);
    if (fits) return [condition.userId, condition.alternativeUserId].filter(Boolean);
  }
  return [];
};

test("reading: never saved shows the defaults, saved without stages shows none", () => {
  assert.equal(readStages(undefined, [stage()]).length, 1);
  assert.deepEqual(readStages({}, [stage()]), []);
  assert.deepEqual(readStages({ steps: [] }, [stage()]), []);
  assert.deepEqual(readStages({ steps: "broken" }, [stage()]), []);
});

test("reading: every stage gets an id, and a hole in the list is skipped", () => {
  const steps = readStages({ steps: [{ name: "A" }, null, { name: "B", id: 7 }, {}] }, []);
  assert.deepEqual(
    steps.map(({ id, name }) => [id, name]),
    [
      ["1", "A"],
      ["7", "B"],
    ],
  );
});

test("the same stages are the same, whatever order their keys were written in", () => {
  const { id, name, ...rest } = stage();
  assert.ok(sameStages([stage()], [{ ...rest, name, id }]));
  assert.ok(!sameStages([stage()], [stage({ tat: 25 })]));
});

test("actions: ticking one keeps what was set on the others, in the workflow's order", () => {
  const step = stage({ actions: [{ name: "Reject", requiresComment: true, nextStatus: "Closed" }] });
  const next = withAction(step, "Approve", true, ORDER);
  assert.deepEqual(next.actions, ["Approve", { name: "Reject", requiresComment: true, nextStatus: "Closed" }]);
  assert.deepEqual(withAction(next, "Reject", false, ORDER).actions, ["Approve"]);
  assert.equal(withAction(next, "Approve", true, ORDER), next);
});

test("actions: one the workflow does not list is kept, at the end", () => {
  const next = withAction(stage({ actions: ["Old action", "Reject"] }), "Approve", true, ORDER);
  assert.deepEqual(stageActionNames(next), ["Approve", "Reject", "Old action"]);
});

test("a comment can be made compulsory, and optional again", () => {
  const step = stage({ actions: ["Approve", "Reject"] });
  const asked = withCommentRule(step, "Reject", true);
  assert.deepEqual(asked.actions, ["Approve", { name: "Reject", requiresComment: true }]);
  assert.ok(needsComment(asked, "Reject"));
  assert.ok(!needsComment(asked, "Approve"));
  assert.deepEqual(withCommentRule(asked, "Reject", false).actions, ["Approve", "Reject"]);
  // Anything else set on the action stays.
  const other = stage({ actions: [{ name: "Reject", requiresComment: true, nextStatus: "Closed" }] });
  assert.deepEqual(withCommentRule(other, "Reject", false).actions, [{ name: "Reject", nextStatus: "Closed" }]);
});

test("people: the first and the second approver", () => {
  assert.deepEqual(withPerson(stage({ assignedTo: [] }), 0, "u1").assignedTo, ["u1"]);
  assert.deepEqual(withPerson(stage(), 1, "u2").assignedTo, ["u1", "u2"]);
  assert.deepEqual(withPerson(stage({ assignedTo: ["u1", "u2"] }), 1, "").assignedTo, ["u1"]);
  // A second approver without a first still counts, so the slot is kept.
  assert.deepEqual(withPerson(stage({ assignedTo: ["u1", "u2"] }), 0, "").assignedTo, ["", "u2"]);
  // Nobody left is what a stage starts with, so taking back a choice is not a change to save.
  assert.deepEqual(withPerson(stage(), 0, "").assignedTo, []);
});

test("by project: set, clear, and fill the ones with nobody", () => {
  let step = withAssignmentWay(stage(), "Project-based");
  assert.deepEqual(step.assignedTo, {});
  step = withProjectPerson(step, "p1", "primary", "u1");
  step = withProjectPerson(step, "p1", "alternative", "u2");
  assert.deepEqual(stageProjects(step), { p1: { primary: "u1", alternative: "u2" } });
  assert.deepEqual(
    projectsWithNobody(step, PROJECTS).map((project) => project.id),
    ["p2", "p3"],
  );
  const filled = fillProjects(step, PROJECTS, "u9");
  assert.deepEqual(stageProjects(filled), {
    p1: { primary: "u1", alternative: "u2" },
    p2: { primary: "u9" },
    p3: { primary: "u9" },
  });
  const cleared = withProjectPerson(withProjectPerson(step, "p1", "alternative", ""), "p1", "primary", "");
  assert.deepEqual(cleared.assignedTo, {});
});

test("by project: an approver of a project that is not listed is kept", () => {
  const step = stage({ assignmentType: "Project-based", assignedTo: { elsewhere: { primary: "u5" } } });
  assert.deepEqual(fillProjects(step, PROJECTS.slice(0, 1), "u1").assignedTo, {
    elsewhere: { primary: "u5" },
    p1: { primary: "u1" },
  });
});

test("by value: every value has exactly one band, a limit belonging to the band beneath it", () => {
  const bands = [
    { id: "a", upTo: 100000, first: "buyer", second: "" },
    { id: "b", upTo: 1000000, first: "manager", second: "deputy" },
    { id: "c", upTo: null, first: "director", second: "" },
  ];
  const step = withValueBands(stage({ assignmentType: "Amount-based" }), bands);
  assert.deepEqual(askedFor(step, 0), ["buyer"]);
  assert.deepEqual(askedFor(step, 100000), ["buyer"]);
  assert.deepEqual(askedFor(step, 100000.5), ["manager", "deputy"]);
  assert.deepEqual(askedFor(step, 1000000), ["manager", "deputy"]);
  assert.deepEqual(askedFor(step, 1000001), ["director"]);
  assert.deepEqual(valueBands(step), bands);
  // The database refuses `undefined`.
  assert.ok(!JSON.stringify(toStoredStages([step])).includes("undefined"));
  assert.ok(!("alternativeUserId" in step.assignedTo[0]));
});

test("by value: one band takes every value, nought included", () => {
  const step = withAssignmentWay(stage({ assignedTo: ["u1", "u2"] }), "Amount-based");
  assert.deepEqual(askedFor(step, 0), ["u1", "u2"]);
  assert.deepEqual(askedFor(step, 9e9), ["u1", "u2"]);
});

test("by value: a band is added beneath the last, and the last one left has no limit", () => {
  const one = [{ id: "a", upTo: null, first: "u1", second: "" }];
  const two = addValueBand(one, "b");
  assert.deepEqual(
    two.map(({ id, upTo }) => [id, upTo]),
    [
      ["b", 0],
      ["a", null],
    ],
  );
  assert.ok(isLimitWrong(two, 0));
  assert.deepEqual(removeValueBand(two, "a"), [{ id: "b", upTo: null, first: "", second: "" }]);
  assert.deepEqual(removeValueBand(two, "b"), one);
});

test("by value: limits have to rise", () => {
  const bands = [
    { id: "a", upTo: 500, first: "", second: "" },
    { id: "b", upTo: 500, first: "", second: "" },
    { id: "c", upTo: null, first: "", second: "" },
  ];
  assert.deepEqual(
    bands.map((_, index) => isLimitWrong(bands, index)),
    [false, true, false],
  );
});

test("a gap: nobody named, nobody active, some projects, some values, a way that does not work", () => {
  const context = { ways: WAYS, projects: PROJECTS, isActive: (id) => id !== "left" };
  assert.match(approverGap(stage({ assignedTo: [] }), context), /Nobody is set/);
  assert.match(approverGap(stage({ assignedTo: ["left"] }), context), /can sign in any more/);
  assert.equal(approverGap(stage({ assignedTo: ["left", "u2"] }), context), null);

  const byProject = (assignedTo) => stage({ assignmentType: "Project-based", assignedTo });
  assert.match(approverGap(byProject({}), context), /for any project/);
  assert.match(approverGap(byProject({ p1: { primary: "u1" }, p2: { primary: "u1" } }), context), /for Hilltop/);
  assert.match(approverGap(byProject({ p1: { primary: "u1" } }), context), /2 of 3 projects/);
  assert.equal(approverGap(byProject({ p1: { primary: "", alternative: "u1" }, p2: { primary: "u1" }, p3: { primary: "u1" } }), context), null);

  const byValue = withValueBands(stage({ assignmentType: "Amount-based" }), [
    { id: "a", upTo: 10, first: "u1", second: "" },
    { id: "b", upTo: null, first: "", second: "" },
  ]);
  assert.match(approverGap(byValue, context), /one of the values/);
  assert.match(approverGap(stage({ assignmentType: "Department-based", assignedTo: { d1: { primary: "u1" } } }), context), /by department/);
  // By value works only where the record has one.
  assert.match(approverGap(byValue, { ...context, ways: ["User-based", "Project-based"] }), /by value, which does not work/);
  assert.match(approverGap(stage({ assignmentType: "Amount-based", assignedTo: [] }), context), /Nobody is set/);
});

test("problems: a name, a turnaround, a way past the stage, rising limits", () => {
  const fields = (step, steps = [step]) => stageProblems(step, steps, ["Approve"]).map((problem) => problem.field);
  assert.deepEqual(fields(stage()), []);
  assert.deepEqual(fields(stage({ name: "  " })), ["name"]);
  assert.deepEqual(fields(stage({ tat: 0 })), ["tat"]);
  assert.deepEqual(fields(stage({ tat: Number.NaN })), ["tat"]);
  assert.deepEqual(fields(stage({ actions: ["Reject"] })), ["actions"]);
  assert.deepEqual(fields(stage({ actions: [] })), ["actions"]);
  const twin = stage({ id: "2", name: "check " });
  assert.deepEqual(fields(twin, [stage(), twin]), ["name"]);
  const byValue = withValueBands(stage({ assignmentType: "Amount-based" }), [
    { id: "a", upTo: 0, first: "u1", second: "" },
    { id: "b", upTo: null, first: "u1", second: "" },
  ]);
  assert.deepEqual(fields(byValue), ["limits"]);
});

test("the unsaved changes in words", () => {
  const a = stage({ id: "a", name: "A" });
  const b = stage({ id: "b", name: "B" });
  const c = stage({ id: "c", name: "C" });
  assert.equal(changeWords([a, b], [a, b]), "");
  assert.equal(changeWords([a, b], [a, b, c]), "1 stage added");
  assert.equal(changeWords([a, b], [b]), "1 stage removed");
  assert.equal(changeWords([a, b], [b, a]), "order changed");
  assert.equal(changeWords([a, b], [{ ...a, tat: 8 }, { ...b, tat: 8 }]), "2 stages changed");
  assert.equal(changeWords([a, b], [{ ...b, tat: 8 }, c]), "1 stage added, 1 stage removed, 1 stage changed");
});

test("what is waiting moves when a stage before the end is added, moved or removed", () => {
  const a = stage({ id: "a" });
  const b = stage({ id: "b" });
  const c = stage({ id: "c" });
  assert.ok(!movesWhatIsWaiting([a, b], [a, b, c]));
  assert.ok(!movesWhatIsWaiting([a, b], [{ ...a, tat: 5 }, b]));
  assert.ok(movesWhatIsWaiting([a, b], [c, a, b]));
  assert.ok(movesWhatIsWaiting([a, b], [b, a]));
  assert.ok(movesWhatIsWaiting([a, b], [a]));
});

test("changing the way loses nothing it can keep, and choosing the same way changes nothing", () => {
  const step = stage({ assignedTo: ["u1", "u2"], description: "Look", kind: "verification" });
  assert.equal(withAssignmentWay(step, "User-based"), step);
  const byProject = withAssignmentWay(step, "Project-based");
  assert.equal(byProject.description, "Look");
  assert.equal(byProject.kind, "verification");
  assert.deepEqual(stagePeople(withAssignmentWay(byProject, "User-based")), []);
  assert.equal(approverGap(withAssignmentWay(step, "Amount-based"), { ways: WAYS, projects: [], isActive: everybody }), null);
});
