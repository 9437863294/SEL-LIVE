/** Before and after a deployment, over windows of the same length. */

export interface Side {
  from: number;
  to: number;
  requests: number;
  errors: number;
  avg: number | null;
  p95: number | null;
  p99: number | null;
  cpu: number | null;
  memory: number | null;
  database: number | null;
  instances: number | null;
}
export interface Slip {
  what: string;
  before: number;
  after: number;
}
export const ENOUGH_REQUESTS = 200;

/**
 * What got worse by enough to be worth a look. Small numbers of requests say nothing, and a rise that
 * nobody would feel is none. That it came after a deployment does not make the deployment its cause.
 */
export function slips(before: Side, after: Side): Slip[] {
  if (before.requests < ENOUGH_REQUESTS || after.requests < ENOUGH_REQUESTS) return [];
  const out: Slip[] = [];
  const grown = (what: string, a: number | null, b: number | null, factor: number, least: number) => {
    if (a !== null && b !== null && b >= a * factor && b - a >= least) out.push({ what, before: a, after: b });
  };
  grown('Response time P95', before.p95, after.p95, 1.3, 200);
  grown('Server errors', before.errors / before.requests, after.errors / after.requests, 1.5, 0.01);
  grown('CPU', before.cpu, after.cpu, 1.3, 0.1);
  grown('Memory', before.memory, after.memory, 1.2, 0.1);
  grown('Database reads a request', before.database === null ? null : before.database / before.requests, after.database === null ? null : after.database / after.requests, 1.5, 5);
  return out;
}
