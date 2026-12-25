/**
 * What is kept for a stretch of time, and how stretches are added up.
 *
 * A `Cells` holds one cell per metric: a total, a level or a distribution. The same `mergeCells`
 * folds five-minute slots into an hour, hours into a day and days into a range, so a figure for a
 * month is worked out from its parts and never from an average of averages. `pointOf` turns the
 * result into the plain numbers a screen draws. A metric with no cell is null there — never zero.
 */

import { fromGoogle, isMixed, mean, mergeHistograms, percentile, type GoogleDistribution, type Histogram, type Layout } from './histogram.ts';
import { METRICS, metricsOf, type MetricKey, type MetricSpec, type ResourceKind } from './metrics.ts';
import { MINUTE_MS, SLOT_MS, floorSlot } from './time.ts';

export interface SumCell {
  v: number;
  by?: Record<string, number>;
  /** The highest single minute, for a metric read by the minute. */
  top?: number;
  topAt?: number;
}
export interface GaugeCell {
  max: number;
  maxAt: number;
  sum: number;
  n: number;
}
export interface Cells {
  sums: Partial<Record<MetricKey, SumCell>>;
  gauges: Partial<Record<MetricKey, GaugeCell>>;
  hists: Partial<Record<MetricKey, Histogram>>;
}

export const emptyCells = (): Cells => ({ sums: {}, gauges: {}, hists: {} });
export const isEmpty = (cells: Cells | null | undefined): boolean =>
  !cells || !(Object.keys(cells.sums).length || Object.keys(cells.gauges).length || Object.keys(cells.hists).length);
export const hasMetric = (cells: Cells, key: MetricKey): boolean => Boolean(cells.sums[key] ?? cells.gauges[key] ?? cells.hists[key]);

const mergeSum = (a: SumCell, b: SumCell): SumCell => {
  const out: SumCell = { v: a.v + b.v };
  if (a.by || b.by) {
    out.by = { ...a.by };
    for (const [name, value] of Object.entries(b.by ?? {})) out.by[name] = (out.by[name] ?? 0) + value;
  }
  const best = (b.top ?? -1) > (a.top ?? -1) ? b : a;
  if (best.top !== undefined) {
    out.top = best.top;
    out.topAt = best.topAt;
  }
  return out;
};
const mergeGauge = (a: GaugeCell, b: GaugeCell): GaugeCell => {
  const best = b.max > a.max ? b : a;
  return { max: best.max, maxAt: best.maxAt, sum: a.sum + b.sum, n: a.n + b.n };
};

export function mergeCells(list: Iterable<Cells | null | undefined>): Cells {
  const out = emptyCells();
  for (const cells of list) {
    if (!cells) continue;
    for (const [key, cell] of Object.entries(cells.sums) as Array<[MetricKey, SumCell]>) {
      const held = out.sums[key];
      out.sums[key] = held ? mergeSum(held, cell) : cell;
    }
    for (const [key, cell] of Object.entries(cells.gauges) as Array<[MetricKey, GaugeCell]>) {
      const held = out.gauges[key];
      out.gauges[key] = held ? mergeGauge(held, cell) : cell;
    }
    for (const [key, cell] of Object.entries(cells.hists) as Array<[MetricKey, Histogram]>) {
      const held = out.hists[key];
      out.hists[key] = held ? mergeHistograms(held, cell) : cell;
    }
  }
  return out;
}

/** `next` over `previous`, metric by metric: a metric `next` could not read keeps what was there. */
export function keepMissing(next: Cells, previous: Cells | null | undefined, failed: ReadonlySet<MetricKey>): Cells {
  if (!previous) return next;
  const out: Cells = { sums: { ...next.sums }, gauges: { ...next.gauges }, hists: { ...next.hists } };
  for (const key of failed) {
    if (previous.sums[key]) out.sums[key] = previous.sums[key];
    if (previous.gauges[key]) out.gauges[key] = previous.gauges[key];
    if (previous.hists[key]) out.hists[key] = previous.hists[key];
  }
  return out;
}

/* ── from Google's points ────────────────────────────────────────────────────────────────────── */

export interface RawPoint {
  /** The end of the period the point covers, which is where Google stamps it. */
  end: number;
  value: number | GoogleDistribution;
}
export type SlotMap = Map<number, Cells>;

/** Add one time series of `spec` to the slots of its resource. `group` is its `spec.by` value. */
export function addSeries(slots: SlotMap, spec: MetricSpec, points: readonly RawPoint[], group?: string): void {
  for (const point of points) {
    const start = point.end - spec.period * 1000;
    const slot = floorSlot(start);
    const cells = slots.get(slot) ?? emptyCells();
    slots.set(slot, cells);
    if (spec.shape === 'hist') {
      const h = typeof point.value === 'number' ? null : fromGoogle(point.value);
      if (!h || h.count <= 0) continue;
      const held = cells.hists[spec.key];
      cells.hists[spec.key] = held ? mergeHistograms(held, h) : h;
      continue;
    }
    const value = typeof point.value === 'number' ? point.value : Number.NaN;
    if (!Number.isFinite(value)) continue;
    if (spec.shape === 'gauge') {
      const cell: GaugeCell = { max: value, maxAt: start, sum: value, n: 1 };
      const held = cells.gauges[spec.key];
      cells.gauges[spec.key] = held ? mergeGauge(held, cell) : cell;
      continue;
    }
    const held = cells.sums[spec.key] ?? { v: 0 };
    held.v += value;
    if (group !== undefined) held.by = { ...held.by, [group]: (held.by?.[group] ?? 0) + value };
    cells.sums[spec.key] = held;
  }
}

/** The highest single minute per slot, from every series of a metric read by the minute. */
export function addMinutePeaks(slots: SlotMap, spec: MetricSpec, series: ReadonlyArray<readonly RawPoint[]>): void {
  if (spec.shape !== 'sum' || spec.period !== 60) return;
  const minutes = new Map<number, number>();
  for (const points of series) {
    for (const point of points) {
      if (typeof point.value !== 'number') continue;
      const start = point.end - MINUTE_MS;
      minutes.set(start, (minutes.get(start) ?? 0) + point.value);
    }
  }
  for (const [start, value] of minutes) {
    const cell = slots.get(floorSlot(start))?.sums[spec.key];
    if (cell && value > (cell.top ?? -1)) {
      cell.top = value;
      cell.topAt = start;
    }
  }
}

/**
 * Google leaves a total out when nothing happened, so its absence alone cannot be read as zero. It
 * is zero when the same resource reported something else for that slot and the total itself was read
 * without an error; otherwise it stays missing.
 */
export function fillZeros(slots: SlotMap, kind: ResourceKind, failed: ReadonlySet<MetricKey>): void {
  const totals = metricsOf(kind).filter((spec) => spec.shape === 'sum' && !failed.has(spec.key));
  for (const cells of slots.values()) {
    if (isEmpty(cells)) continue;
    for (const spec of totals) {
      if (cells.sums[spec.key]) continue;
      cells.sums[spec.key] = spec.period === 60 ? { v: 0, top: 0 } : { v: 0 };
    }
  }
}

/* ── the numbers a screen draws ──────────────────────────────────────────────────────────────── */

export interface Point {
  /** The start of the stretch. */
  t: number;
  requests: number | null;
  /** The highest single minute. */
  peakRpm: number | null;
  peakRpmAt: number | null;
  s2: number | null;
  s3: number | null;
  s4: number | null;
  s5: number | null;
  avg: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  /** Fractions 0–1 across instances: the mean, and what 95% of samples stayed under. */
  cpuAvg: number | null;
  cpu: number | null;
  memoryAvg: number | null;
  memory: number | null;
  /** Running instances: the highest minute, and the mean. */
  instances: number | null;
  instancesAvg: number | null;
  /** Requests handled at once by one instance (95th percentile). */
  concurrency: number | null;
  coldStarts: number | null;
  coldMs: number | null;
  billable: number | null;
  cpuTime: number | null;
  memoryTime: number | null;
  sent: number | null;
  received: number | null;
  reads: number | null;
  writes: number | null;
  deletes: number | null;
  /** The share of uptime checks that passed. */
  uptime: number | null;
  /** Minutes measured, so a stretch still running is read as a rate and not as a drop. */
  minutes: number;
  /** The bucket layout changed inside the stretch, so its percentiles cannot be given. */
  mixed: boolean;
}
export type PointKey = Exclude<keyof Point, 't' | 'mixed' | 'minutes'>;

/** Google's class names: "2xx", "4xx"… */
const byClass = (cell: SumCell | undefined, digit: string): number | null =>
  cell ? Object.entries(cell.by ?? {}).reduce((sum, [name, value]) => (name.startsWith(digit) ? sum + value : sum), 0) : null;

const tidy = (value: number | null, digits: number): number | null => (value === null ? null : Number(value.toFixed(digits)));

export function pointOf(t: number, cells: Cells, minutes = 0): Point {
  const { sums, gauges, hists } = cells;
  const requests = sums.requests;
  const latency = hists.latency ?? null;
  const instances = gauges.instances;
  const uptime = gauges.uptime;
  // No cold start was reported while the service itself was: that is a count of none.
  const coldStarts = hists.startups ? hists.startups.count : requests ? 0 : null;
  return {
    t,
    requests: requests?.v ?? null,
    peakRpm: requests?.top ?? null,
    peakRpmAt: requests?.topAt ?? null,
    s2: byClass(requests, '2'),
    s3: byClass(requests, '3'),
    s4: byClass(requests, '4'),
    s5: byClass(requests, '5'),
    avg: tidy(mean(latency), 1),
    p50: tidy(percentile(latency, 0.5), 1),
    p95: tidy(percentile(latency, 0.95), 1),
    p99: tidy(percentile(latency, 0.99), 1),
    cpuAvg: tidy(mean(hists.cpu), 4),
    cpu: tidy(percentile(hists.cpu, 0.95), 4),
    memoryAvg: tidy(mean(hists.memory), 4),
    memory: tidy(percentile(hists.memory, 0.95), 4),
    instances: instances?.max ?? null,
    instancesAvg: instances?.n ? tidy(instances.sum / instances.n, 2) : null,
    concurrency: tidy(percentile(hists.concurrency, 0.95), 1),
    coldStarts,
    coldMs: tidy(mean(hists.startups), 0),
    billable: tidy(sums.billable?.v ?? null, 1),
    cpuTime: tidy(sums.cpuTime?.v ?? null, 1),
    memoryTime: tidy(sums.memoryTime?.v ?? null, 1),
    sent: sums.sent?.v ?? null,
    received: sums.received?.v ?? null,
    reads: sums.reads?.v ?? null,
    writes: sums.writes?.v ?? null,
    deletes: sums.deletes?.v ?? null,
    uptime: uptime?.n ? tidy(uptime.sum / uptime.n, 5) : null,
    minutes,
    mixed: isMixed(latency) || isMixed(hists.cpu) || isMixed(hists.memory),
  };
}
export const emptyPoint = (t: number): Point => pointOf(t, emptyCells());

/** Errors the service itself made, as a share of its requests; null with no requests to judge by. */
export const errorRate = (point: Pick<Point, 'requests' | 's5'>): number | null =>
  point.requests && point.s5 !== null ? point.s5 / point.requests : null;

/** The change from `before` to `now` as a fraction; null when there is nothing to compare with. */
export const change = (now: number | null, before: number | null): number | null =>
  now === null || before === null || before === 0 ? null : (now - before) / before;

export const SLOT_MINUTES = SLOT_MS / MINUTE_MS;
/** Requests a minute over a stretch, by the minutes measured in it. */
export const rateOf = (point: Pick<Point, 'requests' | 'minutes'>): number | null =>
  point.requests === null || !point.minutes ? null : point.requests / point.minutes;

/** Points for the same stretch from resources of different kinds, as one. */
export function overlay(t: number, points: ReadonlyArray<Point | null>): Point {
  const out = emptyPoint(t);
  for (const point of points) {
    if (!point) continue;
    for (const [key, value] of Object.entries(point)) {
      if (key === 't' || key === 'mixed' || key === 'minutes' || value === null) continue;
      out[key as PointKey] = value as number;
    }
    out.minutes = Math.max(out.minutes, point.minutes);
    out.mixed ||= point.mixed;
  }
  return out;
}

/* ── how cells are stored ────────────────────────────────────────────────────────────────────── */

/**
 * As a JSON string: Firestore would otherwise index every bucket, and refuses the nested arrays.
 * Layouts repeat in every slot, so they are written once and referred to by number.
 */
export function encodeCells(list: ReadonlyArray<Cells | null>): string {
  const layouts: Layout[] = [];
  const seen = new Map<string, number>();
  const layoutId = (layout: Layout): number => {
    const key = JSON.stringify(layout);
    const known = seen.get(key);
    if (known !== undefined) return known;
    seen.set(key, layouts.length);
    return layouts.push(layout) - 1;
  };
  const rows = list.map((cells) =>
    isEmpty(cells)
      ? null
      : {
          s: cells!.sums,
          g: cells!.gauges,
          h: Object.fromEntries(
            Object.entries(cells!.hists).map(([key, h]) => [key, [h.count, Number(h.sum.toPrecision(10)), h.parts.map((part) => [layoutId(part.layout), part.counts])]]),
          ),
        },
  );
  return JSON.stringify({ v: 1, layouts, rows });
}

type StoredHistogram = [number, number, Array<[number, number[]]>];
export function decodeCells(text: unknown): Array<Cells | null> {
  if (typeof text !== 'string' || !text) return [];
  const { layouts, rows } = JSON.parse(text) as {
    layouts: Layout[];
    rows: Array<{ s: Cells['sums']; g: Cells['gauges']; h: Record<string, StoredHistogram> } | null>;
  };
  return rows.map((row) =>
    row
      ? {
          sums: row.s,
          gauges: row.g,
          hists: Object.fromEntries(
            Object.entries(row.h).map(([key, [count, sum, parts]]) => [key, { count, sum, parts: parts.map(([id, counts]) => ({ layout: layouts[id], counts })) }]),
          ) as Cells['hists'],
        }
      : null,
  );
}

/** The metrics of `kind` that a set of cells holds nothing for. */
export const missingMetrics = (cells: Cells, kind: ResourceKind): MetricKey[] =>
  METRICS.filter((spec) => spec.kind === kind && !hasMetric(cells, spec.key)).map((spec) => spec.key);
