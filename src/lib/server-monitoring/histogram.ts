/**
 * Distributions as Google Cloud Monitoring reports them, and how they are combined.
 *
 * A percentile cannot be averaged: P95 of a day is not the mean of 24 hourly P95s. So the bucket
 * counts are kept, merged, and percentiles worked out from the merged counts — an estimate, within
 * the width of a bucket. Counts are added only when the bucket boundaries are identical. When they
 * are not (Google changed a metric's layout part-way through a period), the parts are kept side by
 * side: the count and mean stay exact, and `percentile` answers null rather than a wrong number.
 *
 * Layouts: https://cloud.google.com/monitoring/api/ref_v3/rest/v3/TypedValue#bucketoptions
 */

export type Layout =
  | { t: 'exp'; n: number; growth: number; scale: number }
  | { t: 'lin'; n: number; width: number; offset: number }
  | { t: 'exact'; bounds: number[] };

export interface HistogramPart {
  layout: Layout;
  /** Bucket 0 is underflow, the last is overflow; trailing empty buckets are dropped. */
  counts: number[];
}

export interface Histogram {
  count: number;
  sum: number;
  parts: HistogramPart[];
}

/** The API's `Distribution`, as JSON: 64-bit integers arrive as strings. */
export interface GoogleDistribution {
  count?: string | number | null;
  mean?: number | null;
  bucketOptions?: {
    exponentialBuckets?: { numFiniteBuckets?: number | null; growthFactor?: number | null; scale?: number | null } | null;
    linearBuckets?: { numFiniteBuckets?: number | null; width?: number | null; offset?: number | null } | null;
    explicitBuckets?: { bounds?: number[] | null } | null;
  } | null;
  bucketCounts?: Array<string | number> | null;
}

const layoutKey = (layout: Layout): string =>
  layout.t === 'exp' ? `e${layout.n}|${layout.growth}|${layout.scale}` : layout.t === 'lin' ? `l${layout.n}|${layout.width}|${layout.offset}` : `x${layout.bounds.join(',')}`;

export const sameLayout = (a: Layout, b: Layout): boolean => layoutKey(a) === layoutKey(b);

export const bucketTotal = (layout: Layout): number => (layout.t === 'exact' ? layout.bounds.length + 1 : layout.n + 2);

/** The upper bound of bucket `i`; infinity for the overflow bucket. */
export function upperBound(layout: Layout, i: number): number {
  if (i >= bucketTotal(layout) - 1) return Number.POSITIVE_INFINITY;
  if (layout.t === 'exp') return layout.scale * layout.growth ** i;
  if (layout.t === 'lin') return layout.offset + layout.width * i;
  return layout.bounds[i];
}

/** The lower bound of bucket `i`. Every metric kept here is zero or more, so underflow starts at 0. */
export const lowerBound = (layout: Layout, i: number): number => (i <= 0 ? Math.min(0, upperBound(layout, 0)) : upperBound(layout, i - 1));

const trimmed = (counts: number[]): number[] => {
  let end = counts.length;
  while (end > 0 && !counts[end - 1]) end -= 1;
  return counts.slice(0, end);
};

function readLayout(options: GoogleDistribution['bucketOptions']): Layout | null {
  const exp = options?.exponentialBuckets;
  if (exp?.numFiniteBuckets && exp.growthFactor && exp.scale) return { t: 'exp', n: exp.numFiniteBuckets, growth: exp.growthFactor, scale: exp.scale };
  const lin = options?.linearBuckets;
  if (lin?.numFiniteBuckets && lin.width) return { t: 'lin', n: lin.numFiniteBuckets, width: lin.width, offset: lin.offset ?? 0 };
  const bounds = options?.explicitBuckets?.bounds;
  return bounds?.length ? { t: 'exact', bounds: bounds.map(Number) } : null;
}

export function fromGoogle(value: GoogleDistribution | null | undefined): Histogram | null {
  if (!value) return null;
  const count = Number(value.count ?? 0);
  if (!Number.isFinite(count) || count < 0) return null;
  const layout = readLayout(value.bucketOptions);
  const counts = trimmed((value.bucketCounts ?? []).map(Number));
  return { count, sum: count * (value.mean ?? 0), parts: layout && counts.length ? [{ layout, counts }] : [] };
}

export function mergeHistograms(a: Histogram, b: Histogram): Histogram {
  const parts = a.parts.map((part) => ({ layout: part.layout, counts: [...part.counts] }));
  for (const part of b.parts) {
    const match = parts.find((candidate) => sameLayout(candidate.layout, part.layout));
    if (!match) {
      parts.push({ layout: part.layout, counts: [...part.counts] });
      continue;
    }
    part.counts.forEach((count, i) => {
      match.counts[i] = (match.counts[i] ?? 0) + count;
    });
  }
  return { count: a.count + b.count, sum: a.sum + b.sum, parts };
}

export const isMixed = (h: Histogram | null | undefined): boolean => (h?.parts.length ?? 0) > 1;
export const mean = (h: Histogram | null | undefined): number | null => (h && h.count > 0 ? h.sum / h.count : null);

/**
 * The value `q` (0–1) of the samples fall under, read inside its bucket by straight line. In the
 * overflow bucket, which has no upper end, the answer is its lower bound: "at least this much".
 */
export function percentile(h: Histogram | null | undefined, q: number): number | null {
  if (!h || h.count <= 0 || h.parts.length !== 1) return null;
  const { layout, counts } = h.parts[0];
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return null;
  const rank = Math.min(1, Math.max(0, q)) * total;
  let seen = 0;
  for (let i = 0; i < counts.length; i += 1) {
    if (!counts[i]) continue;
    if (seen + counts[i] >= rank) {
      const low = lowerBound(layout, i);
      const high = upperBound(layout, i);
      return Number.isFinite(high) ? low + (high - low) * ((rank - seen) / counts[i]) : low;
    }
    seen += counts[i];
  }
  return lowerBound(layout, counts.length - 1);
}

/** The top of the highest bucket holding a sample: "no more than". Null when that has no upper end. */
export function highest(h: Histogram | null | undefined): number | null {
  if (!h || h.parts.length !== 1) return null;
  const top = upperBound(h.parts[0].layout, h.parts[0].counts.length - 1);
  return Number.isFinite(top) ? top : null;
}
