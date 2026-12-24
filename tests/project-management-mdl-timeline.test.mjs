import test from "node:test";
import assert from "node:assert/strict";

import {
  addMonths,
  axisHeadings,
  bandsOf,
  calendarPeriod,
  dayNumber,
  eventsByDay,
  isoOfDay,
  monthGrid,
  nearestDay,
  placePlans,
  placeWords,
  stepPeriod,
  timeRange,
} from "../src/lib/project-management-mdl-timeline.ts";

const TODAY = "2026-12-23";
const plan = (id, start, end) => ({ id, start, end });
const ids = (rows) => rows.map((row) => row.id);
const span = ({ from, to }) => [isoOfDay(from), isoOfDay(to)];

test("a stored day is read as that day, and nonsense is not a date", () => {
  assert.equal(isoOfDay(dayNumber("2026-12-23")), "2026-12-23");
  assert.equal(isoOfDay(dayNumber("2026-12-23T22:10:00.000Z")), "2026-12-23");
  assert.equal(dayNumber("2026-03-01") - dayNumber("2026-02-28"), 1);
  assert.equal(dayNumber("0026-05-01") < dayNumber("1900-01-01"), true);
  for (const value of ["", undefined, null, "soon", "2026-02-31", "2026-13-01", "12-10-2026"]) assert.equal(dayNumber(value), null);
});

test("plans are placed by their first day, with one date as a mark", () => {
  const { plans, undated, misdated } = placePlans(
    [
      plan("late", "2026-11-01", "2026-11-20"),
      plan("early", "2026-10-05", "2026-10-09"),
      plan("start only", "2026-10-07", ""),
      plan("end only", "", "2026-10-06"),
      plan("none", "", ""),
    ],
    TODAY,
  );
  assert.deepEqual(ids(plans.map(({ row }) => row)), ["early", "end only", "start only", "late"]);
  assert.deepEqual(
    plans.map(({ isMark }) => isMark),
    [false, true, true, false],
  );
  assert.deepEqual(ids(undated), ["none"]);
  assert.deepEqual(misdated, []);
});

test("an end before the start still covers the days between them", () => {
  const [{ from, to, isReversed }] = placePlans([plan("a", "2026-10-20", "2026-10-10")], TODAY).plans;
  assert.deepEqual(span({ from, to }), ["2026-10-10", "2026-10-20"]);
  assert.equal(isReversed, true);
});

test("a year typed wrong is set aside instead of stretching the axis over centuries", () => {
  const { plans, misdated } = placePlans(
    [plan("ok", "2026-10-01", "2026-10-31"), plan("slip", "2026-10-01", "0026-11-01"), plan("far", "2226-01-01", "")],
    TODAY,
  );
  assert.deepEqual(ids(misdated), ["slip", "far"]);
  assert.deepEqual(span(timeRange(plans, TODAY)), ["2026-10-01", "2026-12-31"]);
});

test("the axis is whole months, and reaches today only when it is near", () => {
  const rangeOf = (start, end) => span(timeRange(placePlans([plan("a", start, end)], TODAY).plans, TODAY));
  assert.deepEqual(rangeOf("2026-12-10", "2027-02-03"), ["2026-12-01", "2027-02-28"]);
  assert.deepEqual(rangeOf("2026-08-10", "2026-10-03"), ["2026-08-01", "2026-12-31"]);
  assert.deepEqual(rangeOf("2025-08-10", "2025-10-03"), ["2025-08-01", "2025-10-31"]);
  assert.deepEqual(rangeOf("2027-02-10", "2027-03-03"), ["2026-12-01", "2027-03-31"]);
  assert.deepEqual(span(timeRange([], TODAY)), ["2026-12-01", "2026-12-31"]);
});

test("bands cover the axis without a gap or an overlap", () => {
  const range = timeRange(placePlans([plan("a", "2026-11-10", "2027-05-03")], TODAY).plans, TODAY);
  for (const kind of ["day", "week", "month", "quarter", "year"]) {
    const bands = bandsOf(kind, range);
    assert.equal(bands[0].from, range.from, kind);
    assert.equal(
      bands.reduce((days, band) => days + band.days, 0),
      range.days,
      kind,
    );
    bands.slice(1).forEach((band, index) => assert.equal(band.from, bands[index].from + bands[index].days, kind));
  }
  const labels = (kind, withYear) => bandsOf(kind, range, withYear).map(({ label }) => label);
  assert.deepEqual(labels("month", true).slice(0, 3), ["Nov 2026", "Dec 2026", "Jan 2027"]);
  assert.deepEqual(labels("quarter"), ["Oct–Dec", "Jan–Mar", "Apr–Jun"]);
  assert.deepEqual(labels("year"), ["2026", "2027"]);
  // 1 November 2026 is a Sunday: its week is one day long, and the next starts on the Monday.
  assert.deepEqual(labels("week").slice(0, 3), ["1 Nov", "2 Nov", "9 Nov"]);
});

test("the headings get coarser as the axis is drawn smaller", () => {
  const range = timeRange(placePlans([plan("a", "2026-01-10", "2027-05-03")], TODAY).plans, TODAY);
  const first = (scale) => {
    const { upper, lower } = axisHeadings(range, scale);
    return [upper?.[0].label ?? null, lower[0].label];
  };
  assert.deepEqual(first(32), ["Jan 2026", "1"]);
  assert.deepEqual(first(12), ["Jan 2026", "1 Jan"]);
  assert.deepEqual(first(4), ["2026", "Jan"]);
  assert.deepEqual(first(0.8), ["2026", "Jan–Mar"]);
  assert.deepEqual(first(0.2), [null, "2026"]);
});

test("a calendar period is the whole month, quarter or year a month is in", () => {
  const { months, ...december } = calendarPeriod("month", "2026-12");
  assert.deepEqual(december, { from: "2026-12-01", to: "2026-12-31", label: "December 2026" });
  assert.deepEqual(months, ["2026-12"]);
  const quarter = calendarPeriod("quarter", "2026-11");
  assert.deepEqual(quarter.months, ["2026-10", "2026-11", "2026-12"]);
  assert.equal(quarter.label, "October to December 2026");
  const year = calendarPeriod("year", "2026-11");
  assert.deepEqual([year.from, year.to, year.label, year.months.length], ["2026-01-01", "2026-12-31", "2026", 12]);
});

test("a bar's words go where they fit, in fewer words before in pieces", () => {
  const words = ["Pending, 20 days late", "20 days late"];
  const at = (left, width, axis, isMark = false) => placeWords(words, { left, width, isMark }, axis);
  assert.deepEqual(at(0, 200, 400), { words: words[0], place: "on" });
  assert.deepEqual(at(0, 45, 400), { words: words[0], place: "after" });
  assert.deepEqual(at(300, 45, 400), { words: words[0], place: "before" });
  // A phone: the bar has 95 pixels after it and 45 before.
  assert.deepEqual(at(45, 45, 185), { words: words[1], place: "after" });
  assert.equal(at(45, 45, 120), null);
  assert.equal(at(0, 200, 200, true), null, "a mark has nothing to write on");
  assert.equal(placeWords([undefined, ""], { left: 0, width: 400, isMark: false }, 400), null);
});

test("stepping crosses the year end", () => {
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(stepPeriod("quarter", "2026-11", 1), "2027-02");
  assert.equal(stepPeriod("year", "2026-11", -1), "2025-11");
});

test("a month is drawn in whole weeks from Sunday", () => {
  const days = monthGrid("2026-12");
  assert.equal(days.length % 7, 0);
  assert.equal(days[0].iso, "2026-11-29");
  assert.deepEqual(days.filter((day) => day.isInMonth).map((day) => day.date), Array.from({ length: 31 }, (_, index) => index + 1));
  assert.equal(days.at(-1).iso, "2027-01-02");
  assert.equal(monthGrid("2026-02").length, 28);
});

test("events are kept under their day, and an empty period points at the nearest one", () => {
  const days = eventsByDay([
    { id: "a", date: "2026-10-05" },
    { id: "b", date: "2026-10-05T10:00:00Z" },
    { id: "c", date: "" },
    { id: "d", date: "2027-01-04" },
    { id: "e", date: "2027-03-01" },
  ]);
  assert.deepEqual([...days.keys()], ["2026-10-05", "2027-01-04", "2027-03-01"]);
  assert.deepEqual(ids(days.get("2026-10-05")), ["a", "b"]);
  assert.equal(nearestDay(days.keys(), calendarPeriod("month", "2026-12")), "2027-01-04");
  assert.equal(nearestDay(days.keys(), calendarPeriod("month", "2027-06")), "2027-03-01");
  assert.equal(nearestDay([], calendarPeriod("month", "2027-06")), null);
});
