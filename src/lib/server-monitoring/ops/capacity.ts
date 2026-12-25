/**
 * What more traffic would ask of a service. A range, never a number: nobody knows from the outside how
 * a service behaves at a load it has not had. The low end takes work to grow with requests; the high
 * end adds the waiting that comes with it.
 */

export interface Load {
  /** At the busiest: requests a minute, requests at once in one instance, and instances running. */
  rpm: number;
  concurrency: number | null;
  instances: number;
  /** Shares of what an instance has, at the 95th percentile. */
  cpu: number | null;
  memory: number | null;
  /** Billed instance seconds of a usual month, and what Cloud Run cost in one. */
  billedSeconds: number | null;
  cost: number | null;
}
export interface Plan {
  /** 0.5 is half as much again. */
  growth: number;
  maxInstances: number;
  concurrency: number;
}
export interface Outcome {
  rpm: number;
  instances: [low: number, high: number] | null;
  /** What runs out first. */
  limitedBy: 'concurrency' | 'cpu' | null;
  enough: 'yes' | 'maybe' | 'no' | null;
  cost: [low: number, high: number] | null;
}
/** Above this an instance has no room for a sudden rush. */
const FILL = 0.7;

export function simulate(now: Load, plan: Plan): Outcome {
  const grown = 1 + plan.growth;
  const needs: Array<['concurrency' | 'cpu', number]> = [];
  if (now.concurrency !== null && plan.concurrency > 0) needs.push(['concurrency', (now.concurrency * now.instances * grown) / (plan.concurrency * FILL)]);
  // More requests in one instance do not make its processor faster: this need stays whatever is allowed at once.
  if (now.cpu !== null) needs.push(['cpu', (now.cpu * now.instances * grown) / FILL]);
  if (!needs.length) return { rpm: now.rpm * grown, instances: null, limitedBy: null, enough: null, cost: null };
  const [limitedBy, need] = needs.sort((a, b) => b[1] - a[1])[0];
  const low = Math.max(1, Math.ceil(need));
  // Waiting grows faster than load: a fifth more for each time the traffic doubles, and half of the growth again.
  const high = Math.max(low, Math.ceil(need * (1.2 + Math.max(0, plan.growth) * 0.5)));
  return {
    rpm: now.rpm * grown,
    instances: [low, high],
    limitedBy,
    enough: plan.maxInstances >= high ? 'yes' : plan.maxInstances >= low ? 'maybe' : 'no',
    // Some of the bill is there without any traffic; at least that part does not grow.
    cost: now.cost === null ? null : [now.cost * (1 + plan.growth * 0.5), now.cost * (1 + plan.growth * 1.3)].map((value) => Math.max(0, value)).sort((a, b) => a - b) as [number, number],
  };
}
