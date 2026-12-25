/**
 * What deserves somebody's attention, worked out by fixed rules from collected figures. No outside AI is
 * asked and nothing is sent anywhere. Each finding says what was measured, over what time, and how good
 * the evidence is; what it might mean is marked as such.
 */

export type Evidence = 'strong' | 'moderate' | 'weak';
export const EVIDENCE: Record<Evidence, string> = { strong: 'Strong', moderate: 'Moderate', weak: 'Weak' };
export type Basis = 'measured' | 'estimate' | 'hypothesis';
export const BASES: Record<Basis, string> = { measured: 'Measured', estimate: 'Estimate', hypothesis: 'Possible explanation' };
export type Weight = 'high' | 'medium' | 'low';

export interface Insight {
  id: string;
  issue: string;
  /** Facts, with their figures. */
  observations: string[];
  service: string;
  period: string;
  impact: string;
  action: string;
  evidence: Evidence;
  basis: Basis;
  weight: Weight;
  /** The screen that shows it. */
  link: string;
}

/** Collected figures the rules look at. Null: not known, and then the rule says nothing. */
export interface Facts {
  service: string;
  period: string;
  /** Days with figures. */
  days: number;
  slotsAtLimit: number | null;
  slots: number;
  maxInstances: number | null;
  minInstances: number | null;
  cpuHigh: number | null;
  cpuTypical: number | null;
  memoryHigh: number | null;
  memoryTypical: number | null;
  memoryTrend: { slope: number; fit: number; days: number } | null;
  readsPerRequest: { now: number; before: number } | null;
  readSpikes: number | null;
  slowRoutes: Array<{ route: string; p95: number; n: number }>;
  failingRoutes: Array<{ route: string; failed: number; n: number }>;
  collections: Array<{ name: string; reads: number; n: number; repeated: number }>;
  slips: Array<{ version: string; what: string }>;
  peaks: Array<{ hour: string; days: number; of: number }>;
  quiet: string | null;
  failingJobs: Array<{ name: string; failed: number; n: number }>;
  openJobs: number;
  services: Array<{ name: string; failed: number; n: number }>;
  costRise: { now: number; before: number; currency: string } | null;
  gaps: string[];
  slowMs: number;
}

const n = (value: number, digits = 0) => value.toLocaleString('en-IN', { maximumFractionDigits: digits });
const share = (part: number, whole: number) => `${n((part / whole) * 100, part / whole < 0.1 ? 1 : 0)}%`;
const by = (days: number): Evidence => (days >= 14 ? 'strong' : days >= 5 ? 'moderate' : 'weak');

export function insightsOf(f: Facts): Insight[] {
  const out: Insight[] = [];
  const add = (item: Omit<Insight, 'service' | 'period'> & { service?: string }) => out.push({ service: f.service, period: f.period, ...item });

  if (f.slotsAtLimit !== null && f.slots && f.slotsAtLimit / f.slots >= 0.02)
    add({ id: 'ceiling', issue: 'The service often runs all the instances it may start', observations: [`At the limit of ${n(f.maxInstances!)} in ${share(f.slotsAtLimit, f.slots)} of the time.`], impact: 'Further requests wait or are refused while it lasts.', action: 'Look at Load & Peak Times for when it happens. Then raise the most instances allowed, or make the slowest routes faster.', evidence: by(f.days), basis: 'measured', weight: f.slotsAtLimit / f.slots >= 0.1 ? 'high' : 'medium', link: 'peak-load' });
  if (f.cpuHigh !== null && f.cpuHigh >= 0.85)
    add({ id: 'cpu', issue: 'CPU is close to its limit at busy times', observations: [`${share(f.cpuHigh, 1)} at the busiest, ${f.cpuTypical === null ? 'no usual figure' : `${share(f.cpuTypical, 1)} usually`}.`], impact: 'Answers get slower just when most people wait for them.', action: 'Give each instance more CPU, or allow fewer requests at once in one.', evidence: by(f.days), basis: 'measured', weight: 'high', link: 'infrastructure' });
  if (f.memoryHigh !== null && f.memoryHigh >= 0.9)
    add({ id: 'memory', issue: 'Memory is close to its limit', observations: [`${share(f.memoryHigh, 1)} at the highest.`], impact: 'An instance that runs out is stopped, and the requests in it fail.', action: 'Give each instance more memory, and look in Errors for “Memory limit exceeded”.', evidence: by(f.days), basis: 'measured', weight: 'high', link: 'infrastructure' });
  if (f.memoryTrend && f.memoryTrend.days >= 14 && f.memoryTrend.slope * 30 >= 0.1 && f.memoryTrend.fit >= 0.5)
    add({ id: 'memory-growth', issue: 'Memory use has been growing', observations: [`About ${share(f.memoryTrend.slope * 30, 1)} of the limit more each month, over ${n(f.memoryTrend.days)} days.`], impact: 'It would reach the limit if it went on like this.', action: 'Compare with the growth of requests first. If those did not grow, look for something kept in memory and never let go.', evidence: f.memoryTrend.fit >= 0.8 ? 'moderate' : 'weak', basis: 'hypothesis', weight: 'medium', link: 'capacity' });
  if (f.cpuHigh !== null && f.memoryHigh !== null && f.days >= 7 && f.cpuHigh < 0.3 && f.memoryHigh < 0.45)
    add({ id: 'idle', issue: 'Each instance has more than it uses', observations: [`CPU ${share(f.cpuHigh, 1)} and memory ${share(f.memoryHigh, 1)} at the busiest.`], impact: 'You pay for more than is needed.', action: 'Try less CPU or memory for each instance, at a quiet time, and watch response times for a week.', evidence: by(f.days), basis: 'estimate', weight: 'low', link: 'infrastructure' });
  if (f.readsPerRequest && f.readsPerRequest.before > 0 && f.readsPerRequest.now >= f.readsPerRequest.before * 1.4 && f.readsPerRequest.now - f.readsPerRequest.before >= 5)
    add({ id: 'reads', issue: 'More database reads for the same work', observations: [`${n(f.readsPerRequest.now, 1)} documents for each request, against ${n(f.readsPerRequest.before, 1)} in the period before.`], service: 'Firestore', impact: 'Reads are billed one by one, and pages wait for them.', action: 'See Database Usage for the collections read most, and Deployments for what changed.', evidence: by(f.days), basis: 'measured', weight: 'medium', link: 'database' });
  if (f.readSpikes)
    add({ id: 'read-spikes', issue: 'Hours with far more database reads than usual', observations: [`${n(f.readSpikes)} ${f.readSpikes === 1 ? 'hour' : 'hours'} with three times the usual or more.`], service: 'Firestore', impact: 'One such hour can cost as much as a whole day.', action: 'Open Database Usage for the hour, then Pages & APIs and Scheduled Jobs for what ran in it.', evidence: 'moderate', basis: 'measured', weight: 'medium', link: 'database' });
  for (const { name, reads, n: calls, repeated } of f.collections.filter((item) => item.repeated >= 50 && item.repeated / item.n >= 0.2).slice(0, 3))
    add({ id: `repeated-${name}`, issue: `“${name}” is read many times within single requests`, observations: [`${n(repeated)} of ${n(calls)} reads repeated one in the same request.`, `${n(reads)} documents in all.`], service: 'Firestore', impact: 'Each read adds a wait of its own.', action: 'Read what one request needs together, in one query or one list of documents.', evidence: 'moderate', basis: 'hypothesis', weight: 'medium', link: 'database' });
  for (const { name, reads, n: calls } of f.collections.filter((item) => item.n >= 20 && item.reads / item.n >= 500).slice(0, 3))
    add({ id: `large-${name}`, issue: `Whole lists of “${name}” are read at once`, observations: [`About ${n(reads / calls)} documents in each read, ${n(calls)} times.`], service: 'Firestore', impact: 'Slow answers, and a bill that grows with the list.', action: 'Ask for a page at a time, or keep a summary for what only needs totals.', evidence: 'moderate', basis: 'measured', weight: 'medium', link: 'database' });
  for (const { route, p95, n: calls } of f.slowRoutes.slice(0, 3))
    add({ id: `slow-${route}`, issue: `${route} is slow`, observations: [`P95 of ${n(p95 / 1000, 1)} s over ${n(calls)} requests.`], impact: 'One in twenty people who open it wait at least this long.', action: 'Open its slow requests in Traces: they show whether the database, another service or the app took the time.', evidence: calls >= 500 ? 'strong' : 'moderate', basis: 'measured', weight: p95 >= f.slowMs * 3 ? 'high' : 'medium', link: 'performance' });
  for (const { route, failed, n: calls } of f.failingRoutes.slice(0, 3))
    add({ id: `failing-${route}`, issue: `${route} keeps failing`, observations: [`${n(failed)} of ${n(calls)} requests, ${share(failed, calls)}.`], impact: 'What people tried to do there did not work.', action: 'Open Errors for this route, and assign the most frequent one.', evidence: calls >= 200 ? 'strong' : 'moderate', basis: 'measured', weight: failed / calls >= 0.1 ? 'high' : 'medium', link: 'errors' });
  for (const { name, failed, n: calls } of f.services.slice(0, 3))
    add({ id: `service-${name}`, issue: `${name} often does not answer`, observations: [`${n(failed)} of ${n(calls)} calls failed, ${share(failed, calls)}.`], service: name, impact: 'Whatever depends on it fails or waits.', action: 'See External Integrations for when and how. Check its key if sign-ins were refused, its limits if calls were over quota.', evidence: calls >= 200 ? 'strong' : 'moderate', basis: 'measured', weight: failed / calls >= 0.3 ? 'high' : 'medium', link: 'integrations' });
  for (const { name, failed, n: runs } of f.failingJobs.slice(0, 4))
    add({ id: `job-${name}`, issue: `The job ${name} keeps failing`, observations: [`${n(failed)} of ${n(runs)} runs failed.`], service: name, impact: 'What it does for people behind the scenes is late or missing.', action: 'Open Scheduled Jobs for its last runs, and Logs for what they said.', evidence: runs >= 20 ? 'strong' : 'moderate', basis: 'measured', weight: failed === runs ? 'high' : 'medium', link: 'jobs' });
  if (f.openJobs)
    add({ id: 'open-jobs', issue: 'Scheduled addresses anybody could call', observations: [`${n(f.openJobs)} ${f.openJobs === 1 ? 'route accepts' : 'routes accept'} a call without a secret while CRON_SECRET is not set.`], impact: 'Somebody outside could start these jobs.', action: 'Set CRON_SECRET for the app, and send it from every job that calls them.', evidence: 'strong', basis: 'measured', weight: 'high', link: 'jobs' });
  for (const { version, what } of f.slips.slice(0, 3))
    add({ id: `slip-${version}-${what}`, issue: `${what} went up after a deployment`, observations: [`Compared over the same time before and after ${version}.`], impact: 'People may be waiting longer, or seeing more errors.', action: 'Open Deployments for the figures and the change. Other things happened at the same time, so look before you undo anything.', evidence: 'moderate', basis: 'hypothesis', weight: 'medium', link: 'deployments' });
  if (f.costRise && f.costRise.before > 0 && f.costRise.now >= f.costRise.before * 1.25)
    add({ id: 'cost', issue: 'Spending is rising', observations: [`${n(f.costRise.now)} ${f.costRise.currency} in the last seven whole days, against ${n(f.costRise.before)} in the seven before.`], service: 'Google Cloud', impact: 'If it goes on, the month will cost more than the last one.', action: 'Open Cloud Billing for the service that grew.', evidence: 'strong', basis: 'measured', weight: 'medium', link: 'billing' });
  if (f.peaks.length)
    add({ id: 'peaks', issue: 'Load comes back at the same hours', observations: f.peaks.slice(0, 3).map((peak) => `${peak.hour} on ${n(peak.days)} of ${n(peak.of)} days.`), impact: 'These hours decide how large the service must be.', action: 'Keep large jobs and deployments out of them.', evidence: by(f.days), basis: 'measured', weight: 'low', link: 'peak-load' });
  if (f.quiet)
    add({ id: 'quiet', issue: 'A usual quiet time for maintenance', observations: [`Fewest requests ${f.quiet}.`], impact: 'Work done then disturbs the fewest people.', action: 'Plan deployments and maintenance for it, and set a maintenance window so that no alert goes out.', evidence: by(f.days), basis: 'measured', weight: 'low', link: 'peak-load' });
  if (f.gaps.length) add({ id: 'gaps', issue: 'Parts of the monitoring are not set up', observations: f.gaps, impact: 'Trouble there would not be seen here.', action: 'Go through Settings › Set-up.', evidence: 'strong', basis: 'measured', weight: 'medium', link: 'settings' });

  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.weight] - rank[b.weight]);
}
