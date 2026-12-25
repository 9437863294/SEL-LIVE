import 'server-only';

/**
 * Reports, put together from the same answers the screens give, so that a report and a screen never
 * say different things. Each part needs the permission of its screen; without it the part is left out
 * and named as left out.
 */

import { change, errorRate } from '../aggregate';
import { EVIDENCE } from '../ops/insights';
import { PRIORITIES, STEPS } from '../ops/incidents';
import { PART_RIGHTS, REPORT_TYPES, type Part, type Report, type ReportSection, type ReportType } from '../ops/reports';
import { REVIEWS, SECURITY_KINDS } from '../ops/security';
import { DEPLOYMENT_STATES, JOB_STATES, unseenJob } from '../ops/views';
import { ERROR_STATUSES } from '../app/errors';
import { KIND_LABELS } from '../app/route-match';
import { SERVICE_STATES, type RouteRow } from '../app/views';
import { VITAL_NAMES } from '../app/vitals';
import { bytes, count, dayName, duration, fullDay, hoursName, moment, percent, period, rate, span, versus } from '../format';
import type { MonitoringRights } from '../permissions';
import { DAY_MS, floorDay } from '../time';
import { integrations, modules, pageSpeed, performance } from './app-views';
import { errors } from './error-views';
import { listIncidents } from './ops-lists';
import { billing, capacity, databaseUsage, deployments, insights, jobs, security, uptime } from './ops-views';
import { dashboard, infrastructure, network, peakLoad } from './views';

interface Ask {
  query: URLSearchParams;
  now: number;
  rights: MonitoringRights;
  technical: boolean;
}
const section = (part: Part, title: string, more: Partial<ReportSection> = {}): ReportSection => ({ part, title, text: [], figures: [], tables: [], charts: [], ...more });
const against = (now: number | null, before: number | null) => {
  const text = versus(change(now, before));
  return change(now, before) === null ? undefined : text === '0%' ? 'about the same as in the period before' : `${text} against the period before`;
};
const figure = (label: string, value: string, note?: string) => ({ label, value, ...(note ? { note } : {}) });
const left = (label: string) => ({ label });
const right = (label: string) => ({ label, right: true });
const money = (value: number | null, currency: string) => (value === null ? 'No data' : `${value.toLocaleString('en-IN', { maximumFractionDigits: Math.abs(value) < 100 ? 2 : 0 })} ${currency}`);
const labelOf = (t: number, grain: string) => (grain === 'day' ? dayName(t) : moment(t));

const routeTable = (title: string, rows: readonly RouteRow[], technical: boolean) => ({
  title,
  columns: [left('Route'), left('Method'), left('Module'), right('Requests'), right('Average'), right('P95'), ...(technical ? [right('P99'), right('Slowest'), right('Timed out')] : []), right('Failed')],
  rows: rows.map((row) => [row.route, row.method, row.module || 'Several', row.n, duration(row.avg), duration(row.p95), ...(technical ? [duration(row.p99), duration(row.max), row.timeouts] : []), percent(row.failed, 2)]),
});

const BUILD: Record<Part, (ask: Ask) => Promise<ReportSection>> = {
  async health({ query, now }) {
    const { total, previous, rows, meta } = await dashboard(query, now);
    return section('health', 'Summary of the servers', {
      figures: [figure('Requests', count(total.requests), against(total.requests, previous.requests)), figure('Average response time', duration(total.avg), against(total.avg, previous.avg)), figure('Response time P95', duration(total.p95), against(total.p95, previous.p95)), figure('Response time P99', duration(total.p99), against(total.p99, previous.p99)), figure('Server errors', percent(errorRate(total), 2)), figure('Most instances', count(total.instances)), figure('Cold starts', count(total.coldStarts)), figure('Network traffic', bytes(total.sent === null && total.received === null ? null : (total.sent ?? 0) + (total.received ?? 0)))],
      charts: [{ title: 'Requests', unit: 'requests', labels: rows.map((row) => labelOf(row.t, meta.range.grain)), values: rows.map((row) => row.requests) }, { title: 'Response time P95', unit: 'ms', labels: rows.map((row) => labelOf(row.t, meta.range.grain)), values: rows.map((row) => row.p95) }],
    });
  },
  async utilisation({ query, now, technical }) {
    const [{ rows }, { total, rows: points, meta }] = await Promise.all([infrastructure(query, now), dashboard(query, now)]);
    return section('utilisation', 'CPU, memory and instances', {
      figures: [figure('CPU used, P95', percent(total.cpu, 0)), figure('CPU used, average', percent(total.cpuAvg, 0)), figure('Memory used, P95', percent(total.memory, 0)), figure('Memory used, average', percent(total.memoryAvg, 0))],
      tables: [{ title: 'Services', columns: [left('Service'), left('Region'), right('CPU given'), right('Memory given'), right('CPU used'), right('Memory used'), right('Most instances'), right('Allowed'), ...(technical ? [right('Added'), right('Removed')] : [])], rows: rows.filter((row) => row.resource.kind === 'run').map((row) => [row.resource.name, row.resource.region, row.resource.config?.cpu ?? 'No data', row.resource.config?.memoryMiB ? `${count(row.resource.config.memoryMiB)} MiB` : 'No data', percent(row.total.cpu, 0), percent(row.total.memory, 0), row.total.instances, row.resource.config?.maxInstances ?? 'No data', ...(technical ? [row.scaleUps, row.scaleDowns] : [])]) }],
      charts: [{ title: 'CPU used, P95', unit: '%', labels: points.map((row) => labelOf(row.t, meta.range.grain)), values: points.map((row) => row.cpu && row.cpu * 100) }, { title: 'Memory used, P95', unit: '%', labels: points.map((row) => labelOf(row.t, meta.range.grain)), values: points.map((row) => row.memory && row.memory * 100) }],
    });
  },
  async peaks({ query, now }) {
    const view = await peakLoad(query, now);
    const { sustained } = view;
    const peak = (name: string, found: { from: number; to: number; value: number } | null, write: (value: number) => string) => (found ? [[name, write(found.value), period(found.from, found.to), span((found.to - found.from) / 60_000)]] : []);
    return section('peaks', 'Peak load times', {
      text: [
        ...(view.recurring.length ? [`Load comes back at ${view.recurring.slice(0, 3).map((item) => `${hoursName(item.hour)} (${item.days} of ${item.of} days)`).join(', ')}.`] : []),
        ...(view.quiet ? [`The quietest time is ${hoursName(view.quiet.hour, view.quiet.length)}.`] : []),
        ...(view.business.share !== null ? [`${percent(view.business.share, 0)} of the requests came in business hours.`] : []),
        ...(view.ceiling?.minutes ? [`The service ran all the instances it may start for ${span(view.ceiling.minutes)}.`] : []),
      ],
      figures: [figure('Busiest minute', count(view.total.peakRpm), view.total.peakRpmAt ? moment(view.total.peakRpmAt) : undefined), figure('Busiest hour', view.busiestHour ? count(view.busiestHour.requests) : 'No data', view.busiestHour ? moment(view.busiestHour.t) : undefined), figure('Busiest day', view.busiestDay ? count(view.busiestDay.requests) : 'No data', view.busiestDay ? dayName(view.busiestDay.t) : undefined)],
      tables: [{ title: 'Highest averages held for 15 minutes', columns: [left('Peak of'), right('Value'), left('When'), right('Lasted')], rows: [...peak('Requests', sustained.requests, (value) => `${rate(value / 5)} a minute`), ...peak('CPU', sustained.cpu, (value) => percent(value, 0)), ...peak('Memory', sustained.memory, (value) => percent(value, 0)), ...peak('Response time P95', sustained.latency, duration)] }],
    });
  },
  async performance({ query, now }) {
    const { total, compared, rows, meta } = await performance(query, now);
    const note = (key: 'n' | 'avg' | 'p95' | 'p99') => against(compared?.same[key] ?? null, compared?.before[key] ?? null);
    return section('performance', 'Application performance', {
      figures: [figure('Requests people waited for', count(total.n), note('n')), figure('Average response time', duration(total.avg), note('avg')), figure('Response time P95', duration(total.p95), note('p95')), figure('Response time P99', duration(total.p99), note('p99')), figure('Success rate', percent(total.success, 2)), figure('Server errors', percent(total.failed, 2), `${count(total.errors)} requests`), figure('Timed out', count(total.timeouts))],
      charts: [{ title: 'Response time P95 of the application', unit: 'ms', labels: rows.map((row) => labelOf(row.t, meta.range.grain)), values: rows.map((row) => row.p95) }],
    });
  },
  async routes({ query, now, technical }) {
    const { routes } = await performance(query, now);
    const seen = routes.filter((row) => row.n >= 20);
    const most = technical ? 25 : 10;
    return section('routes', 'Slowest and most failing routes', { tables: [routeTable('Slowest routes, of those with 20 requests or more', [...seen].sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)).slice(0, most), technical), routeTable('Most failures', routes.filter((row) => row.errors).sort((a, b) => b.errors - a.errors).slice(0, most), technical)] });
  },
  async api({ query, now, technical }) {
    const asked = new URLSearchParams(query);
    asked.set('kind', 'api');
    const { total, routes } = await performance(asked, now);
    return section('api', KIND_LABELS.api, { figures: [figure('API requests', count(total.n)), figure('Average response time', duration(total.avg)), figure('Response time P95', duration(total.p95)), figure('Server errors', percent(total.failed, 2))], tables: [routeTable('API routes, busiest first', routes.slice(0, technical ? 100 : 30), technical)] });
  },
  async modules({ query, now }) {
    const { rows, known } = await modules(query, now);
    const seen = (value: number | null) => (known ? value : 'No data');
    return section('modules', 'Use of the modules', { text: ['People are estimates. None of this is a share of the bill.'], tables: [{ title: 'Modules, most visited first', columns: [left('Module'), right('Page visits'), right('People'), right('Requests'), right('P95'), right('Failed'), right('Database calls')], rows: rows.map((row) => [row.module, seen(row.views), seen(row.people ?? 0), row.n, duration(row.p95), percent(row.failed, 2), seen(row.database)]) }] });
  },
  async speed({ query, now }) {
    const { vitals, rows, views, measured } = await pageSpeed(query, now);
    const write = (vital: string, value: number | null | undefined) => (value === null || value === undefined ? 'No data' : vital === 'CLS' ? value.toFixed(3) : duration(value));
    return section('speed', 'Page speed for real users', { text: ['Each figure is at the 75th percentile: three of four visits were this good or better.', `${count(measured)} page loads were measured, of ${count(views)} pages opened.`], figures: vitals.map((item) => figure(`${VITAL_NAMES[item.vital]} (${item.vital})`, write(item.vital, item.p75), item.n ? `${percent(item.good / item.n, 0)} of ${count(item.n)} good` : undefined)), tables: [{ title: 'Pages, most measured first', columns: [left('Page'), left('Module'), right('Samples'), right('LCP'), right('INP'), right('CLS'), right('TTFB')], rows: rows.slice(0, 40).map((row) => [row.name, row.module ?? 'Several', Math.max(0, ...Object.values(row.vitals).map((item) => item.n)), ...(['LCP', 'INP', 'CLS', 'TTFB'] as const).map((vital) => write(vital, row.vitals[vital]?.p75))]) }] });
  },
  async database({ query, now, rights, technical }) {
    const view = await databaseUsage(query, now, rights.billing);
    const { total, previous, rows, meta } = view;
    return section('database', 'Database usage', {
      figures: [figure('Reads', count(total.reads), against(total.reads, previous.reads)), figure('Writes', count(total.writes), against(total.writes, previous.writes)), figure('Deletes', count(total.deletes), against(total.deletes, previous.deletes)), figure('Reads a request', total.reads !== null && total.requests ? (total.reads / total.requests).toFixed(1) : 'No data'), ...(view.cost ? [figure('Cost this month', money(view.cost.value, view.cost.currency))] : [])],
      tables: [...(view.collections.length ? [{ title: 'Collections read by the server (estimate of the app’s own tracker)', columns: [left('Collection'), right('Reads'), right('Documents'), right('Documents a read'), right('Repeated')], rows: view.collections.slice(0, technical ? 50 : 15).map((row) => [row.name, row.n, row.docs, Number(row.each.toFixed(1)), row.repeated]) }] : []), ...(view.spikes.length ? [{ title: 'Hours with far more reads than usual', columns: [left('When'), right('Reads'), right('Usual')], rows: view.spikes.map((item) => [moment(item.t), item.value, Math.round(item.usual)]) }] : [])],
      charts: [{ title: 'Document reads', unit: 'documents', labels: rows.map((row) => labelOf(row.t, meta.range.grain)), values: rows.map((row) => row.reads) }],
    });
  },
  async network({ query, now }) {
    const { total, previous, rows, meta, spikes } = await network(query, now);
    return section('network', 'Network traffic', { figures: [figure('Received', bytes(total.received), against(total.received, previous.received)), figure('Sent', bytes(total.sent), against(total.sent, previous.sent))], tables: spikes.length ? [{ title: 'Unusual hours', columns: [left('When'), left('Direction'), right('Traffic'), right('Usual')], rows: spikes.map((item) => [moment(item.t), item.direction === 'sent' ? 'Sent' : 'Received', bytes(item.value), bytes(item.usual)]) }] : [], charts: [{ title: 'Bytes sent', unit: 'bytes', labels: rows.map((row) => labelOf(row.t, meta.range.grain)), values: rows.map((row) => row.sent) }] });
  },
  async integrations({ query, now }) {
    const { rows } = await integrations(query, now);
    return section('integrations', 'External integrations', { tables: [{ title: 'Services called by the server', columns: [left('Service'), left('Status'), right('Calls'), right('Average'), right('P95'), right('Success'), right('Timed out'), right('Sign-in refused')], rows: rows.map((row) => [row.name, SERVICE_STATES[row.state], row.n, duration(row.avg), duration(row.p95), percent(row.success, 1), row.timeouts, row.auth]) }] });
  },
  async errors({ query, now, technical }) {
    const { rows, counts } = await errors(query, now, false);
    return section('errors', 'Major errors', { figures: [figure('Open', count(counts.open)), figure('Resolved', count(counts.resolved)), figure('Ignored', count(counts.ignored))], tables: [{ title: 'Errors, most frequent first', columns: [left('Error'), left('Module'), ...(technical ? [left('Route'), left('Version')] : []), right('Times'), left('Status'), left('Last seen')], rows: rows.slice(0, technical ? 50 : 10).map((row) => [`${row.type}: ${row.text}`.slice(0, 300), row.module || 'Not known', ...(technical ? [row.route || 'Not known', row.version ?? 'Not known'] : []), row.n, ERROR_STATUSES[row.status], moment(row.lastSeen)]) }] });
  },
  async incidents({ query, now }) {
    const { meta } = await dashboard(query, now);
    const { rows } = await listIncidents(now);
    const own = rows.filter((row) => row.startedAt < meta.range.to && (row.resolvedAt ?? now) >= meta.range.from);
    return section('incidents', 'Incidents', { text: own.length ? [] : ['There was no incident in the period.'], tables: own.length ? [{ title: 'Incidents of the period', columns: [left('Number'), left('Incident'), left('Priority'), left('Status'), left('Began'), left('Resolved')], rows: own.map((row) => [`INC-${row.number}`, row.title, PRIORITIES[row.priority], STEPS[row.status], moment(row.startedAt), row.resolvedAt ? moment(row.resolvedAt) : 'Not yet']) }] : [] });
  },
  async uptime({ query, now }) {
    const { checks, target, detect, resolve } = await uptime(query, now);
    if (!checks.length) return section('uptime', 'Uptime and availability', { text: ['No uptime check is set up in Google Cloud, so availability is not known. That requests were answered does not show that the site was always there.'] });
    return section('uptime', 'Uptime and availability', {
      figures: [...checks.map((check) => figure(check.name, percent(check.passed, 3), check.objective.kept === null ? undefined : `${check.objective.kept ? 'Kept' : 'Missed'} the ${target}% promised`)), figure('Mean time to detect', span(detect)), figure('Mean time to recover', span(resolve))],
      tables: [{ title: 'Outages', columns: [left('Check'), left('When'), right('Lasted')], rows: checks.flatMap((check) => check.outages.map((outage) => [check.name, period(outage.from, outage.to), span((outage.to - outage.from) / 60_000)])) }],
    });
  },
  async cost({ query, now }) {
    const view = await billing(now);
    if (!view.configured || view.readAt === null || !view.days.length) return section('cost', 'Cloud cost', { text: [view.configured ? 'The billing export has not been read yet.' : 'Google Cloud’s billing export is not connected.'] });
    // Whole days only, and only when the export has all of them.
    const { meta } = await dashboard(query, now);
    const own = view.days.filter((day) => day.t >= meta.range.from && day.t < meta.range.to);
    const spent = own.length && view.days[0].t <= meta.range.from ? own.reduce((sum, day) => sum + day.value, 0) : null;
    // Google adds to a day for up to two days after it.
    const open = meta.range.to > floorDay(now) - DAY_MS;
    return section('cost', 'Cloud cost', {
      text: [`Reported by Google up to ${moment(view.exportedAt)}. The newest days are still being added to. Besides the cost in the period, this part is about the calendar month.`],
      figures: [figure('In the period', money(spent, view.currency), spent !== null && open ? SO_FAR : undefined), figure('This month so far', money(view.thisMonth, view.currency)), figure('Last month', money(view.lastMonth, view.currency)), figure('Estimated for the whole month', money(view.estimate?.value ?? null, view.currency), 'Estimate'), figure('Credits', money(view.credits, view.currency)), ...(view.budget ? [figure('Of the budget', percent(view.budget.share, 0))] : []), figure('For 1,000 requests', money(view.perThousand, view.currency))],
      tables: [{ title: 'By service, before credits', columns: [left('Service'), right('This month'), right('Last month, same days')], rows: view.services.map((item) => [item.name, Number(item.value.toFixed(2)), item.before === null ? null : Number(item.before.toFixed(2))]) }],
      charts: [{ title: 'Cost a day', unit: view.currency, labels: view.days.map((day) => dayName(day.t)), values: view.days.map((day) => day.value) }],
    });
  },
  async deployments({ query, now, technical }) {
    const { rows, meta } = await deployments(query, now, false);
    const all = rows.filter((row) => row.at !== null && row.at >= meta.range.from && row.at < meta.range.to);
    const own = all.slice(0, 8);
    const opened = await Promise.all(own.filter((row) => row.revision).map(async (row) => {
      const asked = new URLSearchParams(query);
      asked.set('deployment', row.id);
      return { row, comparison: (await deployments(asked, now, false)).opened?.comparison ?? null };
    }));
    return section('deployments', 'Deployments', {
      text: [all.length > own.length ? `${count(all.length)} deployments in the period; the newest ${own.length} are listed.` : `${count(all.length)} in the period.`, 'Before and after are compared over the same length of time. That something changed after a deployment does not show that it caused it.'],
      tables: [
        { title: 'Deployments of the period', columns: [left('Version'), left('Deployed'), left('Status'), ...(technical ? [left('Commit')] : []), left('Change'), right('Build')], rows: own.map((row) => [row.id, moment(row.at), DEPLOYMENT_STATES[row.status], ...(technical ? [row.commit?.slice(0, 8) ?? 'Not known'] : []), row.message ?? 'Not known', duration(row.took)]) },
        { title: 'Before and after', columns: [left('Version'), left('Compared over'), right('P95 before'), right('P95 after'), right('Errors before'), right('Errors after'), right('CPU before'), right('CPU after')], rows: opened.flatMap(({ row, comparison }) => (comparison ? [[row.id, span((comparison.after.to - comparison.after.from) / 60_000), duration(comparison.before.p95), duration(comparison.after.p95), percent(comparison.before.requests ? comparison.before.errors / comparison.before.requests : null, 2), percent(comparison.after.requests ? comparison.after.errors / comparison.after.requests : null, 2), percent(comparison.before.cpu, 0), percent(comparison.after.cpu, 0)]] : [])) },
      ],
    });
  },
  async security({ query, now }) {
    const view = await security(query, now, false);
    return section('security', 'Security and audit', { text: ['Who did something is not named here; Security & Audit shows it to those who may see it.', ...(view.more ? [`More than ${count(view.rows.length)} events in the period: the figures count the newest ${count(view.rows.length)} only.`] : []), ...(view.rows.length > 100 ? ['The newest 100 are listed.'] : [])], figures: [figure('Events', view.more ? `More than ${count(view.rows.length)}` : count(view.rows.length)), figure('To be reviewed', count(view.rows.filter((event) => event.review === 'open' && event.severity !== 'info').length)), figure('Failed sign-ins', count(view.failedSignIns)), figure('Job calls turned away', count(view.turnedAway))], tables: [{ title: 'Events, newest first', columns: [left('When'), left('Event'), left('Severity'), left('Action'), left('Source'), left('Review')], rows: view.rows.slice(0, 100).map((event) => [moment(event.at), SECURITY_KINDS[event.kind], event.severity, event.action, event.source, REVIEWS[event.review]]) }] });
  },
  async jobs({ query, now }) {
    const { rows } = await jobs(query, now);
    return section('jobs', 'Scheduled jobs', { tables: [{ title: 'Jobs', columns: [left('Job'), left('Schedule'), left('Status'), right('Runs'), right('Failed'), right('Missed'), right('Average'), left('Last success')], rows: rows.map((row) => [row.name, row.schedule, JOB_STATES[row.state], ...(unseenJob(row) ? [null, null] : [row.runs, row.failed]), row.missed, duration(row.avg), row.lastOk ? moment(row.lastOk) : 'No data']) }] });
  },
  async capacity({ query, now, rights }) {
    const view = await capacity(query, now, rights.billing);
    return section('capacity', 'Capacity', {
      text: [`A straight line through ${count(view.days)} whole days, carried on. Anything that changes how the service is used will prove it wrong.`],
      figures: [figure('Instances allowed', count(view.limits.maxInstances)), figure('At that limit', percent(view.saturation.instances, 1), 'of the time')],
      tables: [{ title: 'Growth', columns: [left('Figure'), right('Now'), right('Change a month'), right('In 30 days'), right('In 90 days'), right('Fit')], rows: view.lines.map((line) => { const write = (value: number) => (line.key === 'cpu' || line.key === 'memory' ? percent(value, 0) : count(value, value < 100 ? 1 : 0)); return [line.label, ...(line.trend ? [write(line.trend.level), `${line.trend.month >= 0 ? '+' : '−'}${write(Math.abs(line.trend.month))}`, write(line.trend.in30), write(line.trend.in90), percent(line.trend.fit, 0)] : ['No data', 'No data', 'No data', 'No data', 'No data'])]; }) }],
    });
  },
  async insights({ query, now, rights }) {
    const { insights: found, period: over } = await insights(query, now, rights.billing);
    return section('insights', 'Recommended actions', { text: found.length ? [`Found by fixed rules in the figures of ${over}. A week is looked at even when the report is for less.`] : [`The rules found nothing that needs attention in ${over}.`], tables: found.length ? [{ title: 'Findings, most important first', columns: [left('Finding'), left('What was seen'), left('What to do'), left('Evidence')], rows: found.slice(0, 12).map((item) => [item.issue, item.observations.join(' '), item.action, EVIDENCE[item.evidence]]) }] : [] });
  },
};

const SO_FAR = 'So far: the last days are not complete';
/** What a manager reads first: a few sentences, each of them a figure that is in the report. */
function summaryOf(sections: readonly ReportSection[]): string[] {
  const find = (part: Part, label: string) => sections.find((item) => item.part === part)?.figures.find((item) => item.label === label);
  const out: string[] = [];
  const requests = find('health', 'Requests');
  if (requests?.value === 'No data') out.push('Nothing was measured on the servers in this period.');
  else if (requests) out.push(`The servers answered ${requests.value} requests${requests.note ? `, ${requests.note}` : ''}.`);
  const [p95, failed] = [find('health', 'Response time P95'), find('health', 'Server errors')];
  if (p95 && failed && p95.value !== 'No data') out.push(`95 of 100 were answered within ${p95.value}${p95.note ? ` (${p95.note})` : ''}, and ${failed.value} failed on the server.`);
  const up = sections.find((item) => item.part === 'uptime');
  if (up?.figures.length) out.push(...up.figures.filter((item) => item.note?.includes('promised')).map((item) => `${item.label} was reachable ${item.value} of the time. ${item.note}.`));
  else if (up) out.push('Availability is not measured from outside.');
  const incidents = sections.find((item) => item.part === 'incidents');
  if (incidents) out.push(incidents.tables.length ? `${count(incidents.tables[0].rows.length)} ${incidents.tables[0].rows.length === 1 ? 'incident' : 'incidents'} in the period.` : 'No incident in the period.');
  const [cost, month] = [find('cost', 'In the period'), find('cost', 'This month so far')];
  if (cost && cost.value !== 'No data') out.push(cost.note === SO_FAR ? `Google Cloud cost ${cost.value} in the period so far: Google has not reported its last days completely.` : `Google Cloud cost ${cost.value} in the period.`);
  else if (month && month.value !== 'No data') out.push(`Google Cloud has cost ${month.value} this month so far.`);
  const actions = sections.find((item) => item.part === 'insights')?.tables[0]?.rows.slice(0, 3) ?? [];
  if (actions.length) out.push(`Most in need of attention: ${actions.map((row) => row[0]).join('; ')}.`);
  return out;
}

export async function buildReport(type: ReportType, query: URLSearchParams, audience: 'management' | 'technical', rights: MonitoringRights, by: string, now: number): Promise<Report> {
  const { title, parts } = REPORT_TYPES[type];
  const { meta } = await dashboard(query, now);
  const allowed = (parts as readonly Part[]).filter((part) => rights[PART_RIGHTS[part]]);
  const missing = (parts as readonly Part[]).filter((part) => !allowed.includes(part)).map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}: no permission`);
  const sections: ReportSection[] = [];
  // One after another: each part asks for days of figures, and all at once is more than a small server holds.
  for (const part of allowed) {
    try {
      sections.push(await BUILD[part]({ query, now, rights, technical: audience === 'technical' }));
    } catch (error) {
      console.error(`[server-monitoring report ${part}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
      missing.push(`${part.charAt(0).toUpperCase()}${part.slice(1)}: could not be read`);
    }
  }
  const service = meta.services.find((item) => item.id === meta.service);
  const { from, to, previous } = meta.range;
  const days = (a: number, b: number) => (b - a >= DAY_MS - 1 ? (b - a <= DAY_MS ? fullDay(a) : `${fullDay(a)} to ${fullDay(b - 1)}`) : period(a, b));
  return { type, title, audience, period: days(from, to), comparedWith: days(previous.from, previous.to), service: service?.name ?? null, environment: service?.environment ?? null, project: meta.service?.split('~')[0] ?? null, generatedAt: now, generatedBy: by, summary: summaryOf(sections), sections, missing, sources: ['Google Cloud Monitoring', 'Google Cloud Logging', ...(sections.some((item) => ['speed', 'modules', 'integrations'].includes(item.part)) ? ['SEL Live’s own measurements'] : []), ...(sections.some((item) => item.part === 'cost') ? ['Google Cloud billing export'] : [])] };
}
