import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOQ_COLUMNS, mergeBoqColumns } from "../src/lib/project-management-boq-columns.ts";
import {
  NO_BOQ_COLUMN_EDITS,
  areBoqColumnsStandard,
  boqColumnChanges,
  boqColumnChangesForLog,
  boqColumnClashes,
  boqColumnHeading,
  boqColumnProblems,
  boqColumnsWithFields,
  describeBoqColumnChange,
  effectiveBoqColumnEdits,
  editedBoqColumns,
  isBoqColumnField,
  isBoqColumnListed,
  isBoqOrderChanged,
  newBoqColumnProblem,
  withBoqColumnAdded,
  withBoqColumnMoved,
  withBoqColumnRemoved,
  withBoqColumnSetting,
  withStandardBoqColumns,
} from "../src/lib/project-management-boq-column-settings.ts";

const column = (key, over = {}) => ({
  key,
  label: key,
  dataType: "text",
  showInCosting: true,
  showInOperational: false,
  ...over,
});
const list = (...columns) => columns.map((each, order) => ({ ...each, order }));
const saved = list(
  column("A"),
  column("B", { label: "Bee", dataType: "number" }),
  column("C", { showInOperational: true }),
  column("D", { showInCosting: false }),
);
const keys = (columns) => columns.map((each) => each.key).join("");
const NEW = { label: "Drawing", dataType: "date", showInCosting: true, showInOperational: false };

test("without edits the columns are the saved ones, the very same objects", () => {
  const edited = editedBoqColumns(saved, NO_BOQ_COLUMN_EDITS);
  assert.deepEqual(edited, saved);
  assert.ok(edited.every((each, place) => each === saved[place]));
  assert.deepEqual(boqColumnChanges(saved, NO_BOQ_COLUMN_EDITS), []);
});

test("a setting changes its own column and leaves the others the same objects", () => {
  const edits = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "A", { label: "  Item  " });
  const edited = editedBoqColumns(saved, edits);
  assert.equal(edited[0].label, "Item");
  assert.equal(edited[1], saved[1]);
  assert.deepEqual(
    boqColumnChanges(saved, edits).map((change) => change.key),
    ["A"],
  );
});

test("a blank name is the column's own, and typing the saved name back is no change", () => {
  const blank = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "B", { label: "   " });
  assert.equal(editedBoqColumns(saved, blank)[1].label, "B");
  const back = withBoqColumnSetting(blank, "B", { label: "Bee " });
  assert.deepEqual(boqColumnChanges(saved, back), []);
});

test("a column moves to a place, and places past the ends are the ends", () => {
  const move = (key, place) => keys(editedBoqColumns(saved, withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, key, place)));
  assert.equal(move("D", 2), "ADBC");
  assert.equal(move("A", 3), "BCAD");
  assert.equal(move("C", 0), "CABD");
  assert.equal(move("B", 99), "ACDB");
  assert.equal(withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "B", 2), NO_BOQ_COLUMN_EDITS);
});

test("moved there and back again, nothing is unsaved", () => {
  const there = withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "A", 4);
  assert.equal(isBoqOrderChanged(saved, there), true);
  const back = withBoqColumnMoved(there, saved, "A", 1);
  assert.equal(back.order, null);
  assert.equal(isBoqOrderChanged(saved, back), false);
});

test("the places follow the order", () => {
  const edits = withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "D", 1);
  assert.deepEqual(
    editedBoqColumns(saved, edits).map((each) => each.order),
    [0, 1, 2, 3],
  );
});

test("an added column comes last, also after a move, and counts as added and not as a move", () => {
  const added = withBoqColumnAdded(NO_BOQ_COLUMN_EDITS, "E", NEW);
  assert.equal(keys(editedBoqColumns(saved, added)), "ABCDE");
  assert.equal(isBoqOrderChanged(saved, added), false);
  const [change] = boqColumnChanges(saved, added);
  assert.equal(change.before, null);
  assert.equal(describeBoqColumnChange(change), "added, called “Drawing”, holds dates, shown in BOQ costing");
  const moved = withBoqColumnAdded(withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "D", 1), "E", NEW);
  assert.equal(keys(editedBoqColumns(saved, moved)), "DABCE");
});

test("a column added by hand keeps its settings when an import turns out to have it", () => {
  const edits = withBoqColumnAdded(NO_BOQ_COLUMN_EDITS, "E", NEW);
  const withFound = list(...saved, column("E", { showInCosting: false }));
  const edited = editedBoqColumns(withFound, edits);
  assert.equal(keys(edited), "ABCDE");
  assert.deepEqual({ ...edited[4] }, { key: "E", ...NEW, order: 4 });
});

test("a removed column goes, with what was set on it", () => {
  const edits = withBoqColumnRemoved(withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "B", { label: "x" }), "B");
  assert.equal(keys(editedBoqColumns(saved, edits)), "ACD");
  assert.deepEqual(
    boqColumnChanges(saved, edits).map((change) => describeBoqColumnChange(change)),
    ["removed"],
  );
  assert.equal(isBoqOrderChanged(saved, edits), false);
});

test("removing what was only just added leaves nothing to save", () => {
  const edits = withBoqColumnRemoved(withBoqColumnAdded(NO_BOQ_COLUMN_EDITS, "E", NEW), "E");
  assert.equal(keys(editedBoqColumns(saved, edits)), "ABCD");
  assert.deepEqual(boqColumnChanges(saved, edits), []);
  // Added again it is back, with the new settings.
  const again = editedBoqColumns(saved, withBoqColumnAdded(edits, "E", { ...NEW, label: "Again" }));
  assert.equal(again[4].label, "Again");
});

test("a removed column can be added again and is not there twice", () => {
  const edits = withBoqColumnAdded(withBoqColumnRemoved(NO_BOQ_COLUMN_EDITS, "B"), "B", NEW);
  const edited = editedBoqColumns(saved, edits);
  assert.equal(keys(edited), "ABCD");
  assert.equal(edited[1].label, "Drawing");
});

test("a column found after the order was chosen comes after it", () => {
  const edits = withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "D", 1);
  const withFound = list(...saved, column("F", { showInCosting: false }));
  assert.equal(keys(editedBoqColumns(withFound, edits)), "DABCF");
  assert.equal(isBoqOrderChanged(withFound, edits), true);
});

test("a change is put in words", () => {
  const say = (key, setting) =>
    describeBoqColumnChange(boqColumnChanges(saved, withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, key, setting))[0]);
  assert.equal(say("A", { label: "Item", showInCosting: false }), "called “Item”, no longer in BOQ costing");
  assert.equal(say("A", { dataType: "yesno", showInOperational: true }), "holds Yes or No, shown in Operational BOQ");
});

test("the log holds each setting from what to what, and the order", () => {
  const edits = withBoqColumnMoved(
    withBoqColumnRemoved(withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "A", { showInOperational: true }), "D"),
    saved,
    "C",
    1,
  );
  const log = boqColumnChangesForLog(saved, edits);
  assert.deepEqual(log["A.showInOperational"], { from: false, to: true });
  assert.deepEqual(log["D.label"], { from: "D", to: null });
  assert.deepEqual(log.order, { from: "A, B, C, D", to: "C, A, B" });
  assert.ok(Object.values(log).every(({ from, to }) => from !== undefined && to !== undefined));
});

test("only what both people touched clashes", () => {
  const mine = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "A", { label: "Mine" });
  const theirs = (over) => list(...saved.map((each) => ({ ...each, ...over[each.key] })));
  assert.deepEqual(boqColumnClashes(saved, saved, mine), []);
  assert.deepEqual(boqColumnClashes(saved, theirs({ B: { label: "Theirs" } }), mine), []);
  assert.deepEqual(boqColumnClashes(saved, theirs({ A: { dataType: "date" } }), mine), []);
  assert.deepEqual(boqColumnClashes(saved, theirs({ A: { label: "Theirs" } }), mine), ["“A”"]);
  assert.deepEqual(boqColumnClashes(saved, theirs({ A: { label: "Mine" } }), mine), []);
  // Both kept: theirs on B, mine on A.
  const kept = editedBoqColumns(theirs({ B: { label: "Theirs" } }), mine);
  assert.deepEqual([kept[0].label, kept[1].label], ["Mine", "Theirs"]);
});

test("what was typed and put back does not undo what somebody else did meanwhile", () => {
  const touched = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "B", { label: "x" });
  const back = withBoqColumnSetting(touched, "B", { label: "Bee" });
  const mine = effectiveBoqColumnEdits(saved, withBoqColumnSetting(back, "A", { label: " Mine ", dataType: "text" }));
  assert.deepEqual(mine.settings, { A: { label: "Mine" } });
  const theirs = list(...saved.map((each) => (each.key === "B" ? { ...each, label: "Theirs" } : each)));
  assert.deepEqual(boqColumnClashes(saved, theirs, mine), []);
  const written = editedBoqColumns(theirs, mine);
  assert.deepEqual([written[0].label, written[1].label], ["Mine", "Theirs"]);
});

test("additions, removals and moves are all kept as edits to write", () => {
  let edits = withBoqColumnAdded(NO_BOQ_COLUMN_EDITS, "E", NEW);
  edits = withBoqColumnRemoved(edits, "D");
  edits = withBoqColumnMoved(edits, saved, "E", 1);
  const mine = effectiveBoqColumnEdits(saved, edits);
  assert.deepEqual(editedBoqColumns(saved, mine), editedBoqColumns(saved, edits));
  assert.deepEqual(mine.settings.E, NEW);
});

test("removals and additions clash when the other person changed the same column", () => {
  const without = (key) => list(...saved.filter((each) => each.key !== key));
  const renamed = list(...saved.map((each) => (each.key === "D" ? { ...each, label: "Theirs" } : each)));
  const removal = withBoqColumnRemoved(NO_BOQ_COLUMN_EDITS, "D");
  assert.deepEqual(boqColumnClashes(saved, renamed, removal), ["“D”"]);
  assert.deepEqual(boqColumnClashes(saved, without("D"), removal), []);
  const rename = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "D", { label: "Mine" });
  assert.deepEqual(boqColumnClashes(saved, without("D"), rename), ["“D”"]);
  const addition = withBoqColumnAdded(NO_BOQ_COLUMN_EDITS, "E", NEW);
  assert.deepEqual(boqColumnClashes(saved, list(...saved, column("E")), addition), ["“Drawing”"]);
  assert.deepEqual(boqColumnClashes(saved, list(...saved, { key: "E", ...NEW }), addition), []);
});

test("two people who both moved columns are told", () => {
  const mine = withBoqColumnMoved(NO_BOQ_COLUMN_EDITS, saved, "A", 2);
  const theirs = list(saved[3], saved[0], saved[1], saved[2]);
  assert.deepEqual(boqColumnClashes(saved, theirs, mine), ["the order of the columns"]);
  assert.deepEqual(boqColumnClashes(saved, theirs, NO_BOQ_COLUMN_EDITS), []);
  // One more column at their end is not a move.
  assert.deepEqual(boqColumnClashes(saved, list(...saved, column("E")), mine), []);
});

test("two columns of one list cannot share a name; in different lists they can", () => {
  const both = boqColumnProblems(
    list(column("Qty"), column("QTY", { label: " qty " }), column("X", { showInOperational: true })),
  );
  assert.deepEqual([...both.columns.keys()], ["Qty", "QTY"]);
  assert.equal(both.columns.get("Qty"), "BOQ costing has another column with this name.");
  const apart = boqColumnProblems(
    list(column("Qty"), column("QTY", { label: "Qty", showInCosting: false, showInOperational: true })),
  );
  assert.equal(apart.columns.size, 0);
});

test("a list without a single column is refused", () => {
  assert.deepEqual(boqColumnProblems(list(column("A"))).lists, ["Operational BOQ needs at least one column."]);
  assert.deepEqual(boqColumnProblems(saved).lists, []);
});

test("a heading that is in the list already is refused, whatever its capitals", () => {
  assert.equal(newBoqColumnProblem("  ", saved), "Enter the heading.");
  assert.equal(newBoqColumnProblem("E", saved), "");
  assert.equal(newBoqColumnProblem(" a ", saved), "This column is in the list already.");
  assert.equal(newBoqColumnProblem("b", saved), "This column is in the list already, shown as “Bee”.");
});

test("back to standard: the standard columns first, in order, and the others kept as they are", () => {
  const messy = mergeBoqColumns(
    [
      { key: "Drawing No", label: "Drawing", dataType: "text", showInCosting: true, showInOperational: true, order: 0 },
      ...DEFAULT_BOQ_COLUMNS.map((each, order) => ({ ...each, order: DEFAULT_BOQ_COLUMNS.length - order })),
    ].map((each) => (each.key === "QTY" ? { ...each, label: "Quantity", showInCosting: false } : each)),
  );
  assert.equal(areBoqColumnsStandard(messy), false);
  const edits = withStandardBoqColumns(withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "Unit", { label: "x" }), messy);
  const edited = editedBoqColumns(messy, edits);
  assert.equal(areBoqColumnsStandard(edited), true);
  assert.equal(edited.length, messy.length);
  assert.deepEqual(
    { ...edited.at(-1) },
    {
      key: "Drawing No",
      label: "Drawing",
      dataType: "text",
      showInCosting: true,
      showInOperational: true,
      order: messy.length - 1,
    },
  );
  assert.deepEqual(
    boqColumnChanges(messy, edits).map((change) => change.key),
    ["QTY"],
  );
});

test("on a set-up that is standard already, going back to standard is no change", () => {
  const standard = mergeBoqColumns(undefined);
  assert.equal(areBoqColumnsStandard(standard), true);
  const edits = withStandardBoqColumns(NO_BOQ_COLUMN_EDITS, standard);
  assert.deepEqual(boqColumnChanges(standard, edits), []);
  assert.equal(isBoqOrderChanged(standard, edits), false);
  assert.deepEqual(boqColumnProblems(standard).lists, []);
  assert.equal(boqColumnProblems(standard).columns.size, 0);
});

test("what is written is read back the same", () => {
  const start = mergeBoqColumns(undefined, ["Drawing No"]);
  let edits = withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "QTY", { label: "", dataType: "text" });
  edits = withBoqColumnMoved(edits, start, "Drawing No", 2);
  edits = withBoqColumnAdded(edits, "Make", NEW);
  const written = editedBoqColumns(start, edits);
  assert.deepEqual(mergeBoqColumns(written), written);
  assert.equal(written[1].key, "Drawing No");
});

test("what the app writes on a line has a name people know, until the company gives it another", () => {
  const fields = ["Drawing No", "surveyedQty", "surveyedAt"];
  const found = boqColumnsWithFields(undefined, fields).slice(-3);
  assert.deepEqual(found.map(({ key, label, dataType }) => [key, label, dataType]), [
    ["Drawing No", "Drawing No", "text"],
    ["surveyedQty", "Surveyed quantity", "number"],
    ["surveyedAt", "Surveyed on", "date"],
  ]);
  assert.ok(found.every(({ showInCosting, showInOperational }) => !showInCosting && !showInOperational));

  // One that is saved keeps what was saved, and a name taken away is the heading's again.
  const kept = boqColumnsWithFields([{ key: "surveyedQty", label: "surveyedQty", dataType: "number", order: 0 }], fields);
  const surveyed = (columns) => columns.find(({ key }) => key === "surveyedQty").label;
  assert.equal(surveyed(kept), "surveyedQty");
  assert.equal(surveyed(editedBoqColumns(kept, withBoqColumnSetting(NO_BOQ_COLUMN_EDITS, "surveyedQty", { label: " " }))), "Surveyed quantity");
  assert.equal(boqColumnHeading("Drawing No"), "Drawing No");
  assert.equal(isBoqColumnField("surveyedBy"), false);
  assert.equal(isBoqColumnField("surveyedByName"), true);
});

test("the list is narrowed by words and by view", () => {
  const listed = (search, view = "all") => saved.filter((each) => isBoqColumnListed(each, { search, view }));
  assert.equal(keys(listed("")), "ABCD");
  assert.equal(keys(listed("bee")), "B");
  assert.equal(keys(listed("", "costing")), "ABC");
  assert.equal(keys(listed("", "operational")), "C");
  assert.equal(keys(listed("", "neither")), "D");
  assert.equal(keys(listed("", "other")), "ABCD");
  const [standard] = mergeBoqColumns(undefined);
  assert.equal(isBoqColumnListed(standard, { search: "", view: "changed" }), false);
  assert.equal(isBoqColumnListed({ ...standard, label: "Site name" }, { search: "", view: "changed" }), true);
  assert.equal(isBoqColumnListed(standard, { search: "", view: "other" }), false);
});
