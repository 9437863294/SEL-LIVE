import assert from "node:assert/strict";
import test from "node:test";
import {
  PM_CHECK_GROUPS,
  PM_CHECK_KEYS,
  PM_CHECK_LEVELS,
  STANDARD_PM_CHECKS,
  changedPmChecks,
  movedPmChecks,
  readPmChecks,
} from "../src/lib/project-management-checks.ts";

test("every check is on the page once, with a sentence for each level", () => {
  const listed = PM_CHECK_GROUPS.flatMap((group) => group.checks);
  assert.deepEqual([...listed.map(({ key }) => key)].sort(), [...PM_CHECK_KEYS].sort());
  for (const { effect, info, title } of listed) {
    assert.ok(title && info);
    assert.equal(new Set(PM_CHECK_LEVELS.map((level) => effect[level])).size, PM_CHECK_LEVELS.length);
  }
});

test("nothing stops anybody until somebody chooses that it should", () => {
  assert.ok(PM_CHECK_KEYS.every((key) => STANDARD_PM_CHECKS[key] !== "stop"));
});

test("a check that was never saved, or holds something else, is at its standard level", () => {
  assert.deepEqual(readPmChecks(undefined), STANDARD_PM_CHECKS);
  const levels = readPmChecks({ drawingBeforeClearance: "stop", openPointsBeforeMdcc: true, updatedAt: "x" });
  assert.equal(levels.drawingBeforeClearance, "stop");
  assert.equal(levels.openPointsBeforeMdcc, STANDARD_PM_CHECKS.openPointsBeforeMdcc);
  assert.equal("updatedAt" in levels, false);
});

test("choosing the saved level again is no change", () => {
  assert.deepEqual(changedPmChecks(STANDARD_PM_CHECKS, {}), []);
  assert.deepEqual(changedPmChecks(STANDARD_PM_CHECKS, { ownDrawingApproval: "off" }), []);
  assert.deepEqual(changedPmChecks(STANDARD_PM_CHECKS, { ownDrawingApproval: "stop" }), ["ownDrawingApproval"]);
});

test("a save sees what somebody else changed, but only of what it would write", () => {
  const now = { ...STANDARD_PM_CHECKS, ownDrawingApproval: "warn", openPointsBeforeMdcc: "stop" };
  assert.deepEqual(movedPmChecks(["ownDrawingApproval"], STANDARD_PM_CHECKS, now), ["ownDrawingApproval"]);
  assert.deepEqual(movedPmChecks(["drawingBeforeClearance"], STANDARD_PM_CHECKS, now), []);
});
