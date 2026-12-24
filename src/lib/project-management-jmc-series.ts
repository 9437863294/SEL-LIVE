/**
 * What saving a JMC number series stores, worked out away from the screen so it can be tested.
 *
 * A series is a counter that the entry screens move on by one each time they give a number. The
 * page shows the counter as it was when the page was read, so by the time somebody saves, it may
 * have moved. A next number nobody touched therefore keeps whatever the series has reached since:
 * writing the figure on the page back (to change a prefix, say) used to rewind the counter and give
 * out numbers already in use.
 *
 * No Firebase and no React: tests/project-management-jmc-series.test.mjs runs it under node.
 */

import type { SerialNumberConfig } from "@/lib/types";
import { jmcNumberOf } from "./project-management-jmc-register.ts";

export const BLANK_SERIES: Readonly<SerialNumberConfig> = {
  prefix: "",
  format: "",
  suffix: "",
  startingIndex: 1,
};

/** The number the next entry of this series gets, as the entry screens build it. */
export const nextSeriesNumber = (series: SerialNumberConfig): string =>
  jmcNumberOf({ ...series, startingIndex: Number(series.startingIndex) || 1 });

/** True when what is typed differs from what the page read. */
export const isSeriesEdited = (typed: SerialNumberConfig, read: SerialNumberConfig): boolean =>
  (typed.prefix ?? "") !== (read.prefix ?? "") ||
  (typed.format ?? "") !== (read.format ?? "") ||
  (typed.suffix ?? "") !== (read.suffix ?? "") ||
  (Number(typed.startingIndex) || 1) !== (Number(read.startingIndex) || 1);

export interface SeriesRepeat {
  /** What the series would have given next. */
  live: number;
  from: number;
  to: number;
}

export interface SeriesSavePlan {
  /** The document to store. */
  after: SerialNumberConfig;
  /** Numbers were given out since the page was read, and the live next number is kept. */
  movedOn: boolean;
  /** The numbers that would be given out a second time; null when there are none. */
  repeats: SeriesRepeat | null;
}

/**
 * `live` is the counter as it stands at this moment, null when it was never saved. `typed` is what
 * the page shows, and `readIndex` the next number the page was given when it loaded.
 */
export function planSeriesSave({
  live,
  typed,
  readIndex,
}: {
  live: SerialNumberConfig | null;
  typed: SerialNumberConfig;
  readIndex: number | undefined;
}): SeriesSavePlan {
  const untouched = live !== null && Number(typed.startingIndex) === readIndex;
  const liveIndex = live?.startingIndex;
  const index = Number(untouched && liveIndex !== undefined ? liveIndex : typed.startingIndex);
  const after: SerialNumberConfig = {
    ...(live ?? {}),
    ...typed,
    prefix: typed.prefix ?? "",
    format: typed.format ?? "",
    suffix: typed.suffix ?? "",
    // Never NaN or below 1: the entry screens would print it into a JMC number.
    startingIndex: Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1,
  };

  // A new prefix, format or suffix makes other numbers, so starting those from 1 repeats nothing.
  const sameWords =
    live !== null &&
    `${live.prefix || ""}${live.format || ""}` === `${after.prefix}${after.format}` &&
    (live.suffix || "") === after.suffix;
  const reached = Number(liveIndex);
  const repeats =
    sameWords && Number.isFinite(reached) && after.startingIndex < reached
      ? { live: reached, from: after.startingIndex, to: reached - 1 }
      : null;

  return {
    after,
    movedOn: untouched && after.startingIndex !== Number(typed.startingIndex),
    repeats,
  };
}
