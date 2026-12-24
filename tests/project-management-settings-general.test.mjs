import assert from "node:assert/strict";
import test from "node:test";

import {
  STANDARD_GENERAL_SETTINGS,
  checkGeneralDraft,
  generalDraft,
  movedGeneralSettings,
  parseGeneralSetting,
  readGeneralSettings,
  stepGeneralSetting,
} from "../src/lib/project-management-settings-general.ts";

const saved = { variationTolerancePct: 5, plausibilityLimitPct: 200, leadTimeDays: 45, stallDays: 14 };

test("a value that was never saved is the standard one, and only a number counts as saved", () => {
  assert.deepEqual(readGeneralSettings(undefined), STANDARD_GENERAL_SETTINGS);
  assert.deepEqual(readGeneralSettings({ leadTimeDays: 0, stallDays: "20", plausibilityLimitPct: Number.NaN }), {
    ...STANDARD_GENERAL_SETTINGS,
    leadTimeDays: 0,
  });
});

test("a typed value must be a number within the limits", () => {
  assert.equal(parseGeneralSetting("variationTolerancePct", " 7.5 "), 7.5);
  assert.equal(parseGeneralSetting("variationTolerancePct", "0"), 0);
  assert.equal(parseGeneralSetting("variationTolerancePct", "101"), null);
  assert.equal(parseGeneralSetting("variationTolerancePct", "-1"), null);
  assert.equal(parseGeneralSetting("variationTolerancePct", ""), null);
  assert.equal(parseGeneralSetting("plausibilityLimitPct", "0"), null);
  assert.equal(parseGeneralSetting("plausibilityLimitPct", "5000"), 5000);
  assert.equal(parseGeneralSetting("stallDays", "0"), null);
  assert.equal(parseGeneralSetting("leadTimeDays", "Infinity"), null);
});

test("the buttons stop at the limits and do not drift", () => {
  assert.equal(stepGeneralSetting("variationTolerancePct", 0.1, 1), 0.6);
  assert.equal(stepGeneralSetting("variationTolerancePct", 0.2, -1), 0);
  assert.equal(stepGeneralSetting("variationTolerancePct", 99.8, 1), 100);
  assert.equal(stepGeneralSetting("stallDays", 1, -1), 1);
  assert.equal(stepGeneralSetting("plausibilityLimitPct", 5, -1), 1);
});

test("only what differs from the saved values is a change, however it is typed", () => {
  const draft = generalDraft(saved);
  assert.deepEqual(checkGeneralDraft(draft, saved), { changed: [], wrong: [] });
  assert.deepEqual(checkGeneralDraft({ ...draft, stallDays: "14.0 " }, saved), { changed: [], wrong: [] });
  assert.deepEqual(checkGeneralDraft({ ...draft, stallDays: "21", leadTimeDays: "" }, saved), {
    changed: ["leadTimeDays", "stallDays"],
    wrong: ["leadTimeDays"],
  });
});

test("a saved value outside today's limits does not count as wrong until it is touched", () => {
  const old = { ...saved, stallDays: 0 };
  assert.deepEqual(checkGeneralDraft(generalDraft(old), old), { changed: [], wrong: [] });
});

test("a setting somebody else changed meanwhile is found, one they left alone is not", () => {
  const now = { ...saved, stallDays: 30, leadTimeDays: 60 };
  assert.deepEqual(movedGeneralSettings(["stallDays"], saved, now), ["stallDays"]);
  assert.deepEqual(movedGeneralSettings(["variationTolerancePct"], saved, now), []);
});
