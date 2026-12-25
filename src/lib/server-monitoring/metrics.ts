/**
 * The Google Cloud metrics this module reads. Every identifier, kind, unit and label here was read
 * from Google's reference on 2026-12-25 — never add one from memory:
 *   https://cloud.google.com/monitoring/api/metrics_gcp_p_z  (Cloud Run)
 *   https://cloud.google.com/monitoring/api/metrics_gcp_d_h  (Firestore)
 *   https://cloud.google.com/monitoring/api/metrics_gcp_i_o  (uptime checks)
 *
 * Google Cloud's own metrics cost nothing to keep; reading them is billed by the time series
 * returned, however many points each holds. So a query groups by as few labels as it can and asks
 * for a long stretch at once.
 */

export type MetricKey =
  | 'requests'
  | 'latency'
  | 'cpu'
  | 'memory'
  | 'instances'
  | 'concurrency'
  | 'startups'
  | 'billable'
  | 'cpuTime'
  | 'memoryTime'
  | 'sent'
  | 'received'
  | 'reads'
  | 'writes'
  | 'deletes'
  | 'calls'
  | 'connections'
  | 'uptime';

export type ResourceKind = 'run' | 'firestore' | 'uptime';

export interface MetricSpec {
  key: MetricKey;
  kind: ResourceKind;
  metric: string;
  resourceType: string;
  /** How points are read: a total, a level, or a distribution. */
  shape: 'sum' | 'gauge' | 'hist';
  aligner: 'ALIGN_DELTA' | 'ALIGN_MAX' | 'ALIGN_FRACTION_TRUE';
  /** Seconds per point. One minute where a per-minute peak is wanted, else five. */
  period: 60 | 300;
  /** A label whose values are kept apart (status class, traffic kind, instance state). */
  by?: string;
  /** The labels that name what is measured. */
  identity: readonly string[];
}

const RUN = { kind: 'run', resourceType: 'cloud_run_revision', identity: ['resource.labels.service_name', 'resource.labels.location'] } as const;
const FIRESTORE = { kind: 'firestore', resourceType: 'firestore.googleapis.com/Database', identity: ['resource.labels.database_id', 'resource.labels.location'] } as const;

export const METRICS: readonly MetricSpec[] = [
  { key: 'requests', ...RUN, metric: 'run.googleapis.com/request_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 60, by: 'metric.labels.response_code_class' },
  { key: 'latency', ...RUN, metric: 'run.googleapis.com/request_latencies', shape: 'hist', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'cpu', ...RUN, metric: 'run.googleapis.com/container/cpu/utilizations', shape: 'hist', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'memory', ...RUN, metric: 'run.googleapis.com/container/memory/utilizations', shape: 'hist', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'instances', ...RUN, metric: 'run.googleapis.com/container/instance_count', shape: 'gauge', aligner: 'ALIGN_MAX', period: 60 },
  { key: 'concurrency', ...RUN, metric: 'run.googleapis.com/container/max_request_concurrencies', shape: 'hist', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'startups', ...RUN, metric: 'run.googleapis.com/container/startup_latencies', shape: 'hist', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'billable', ...RUN, metric: 'run.googleapis.com/container/billable_instance_time', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'cpuTime', ...RUN, metric: 'run.googleapis.com/container/cpu/allocation_time', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'memoryTime', ...RUN, metric: 'run.googleapis.com/container/memory/allocation_time', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'sent', ...RUN, metric: 'run.googleapis.com/container/network/sent_bytes_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300, by: 'metric.labels.kind' },
  { key: 'received', ...RUN, metric: 'run.googleapis.com/container/network/received_bytes_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300, by: 'metric.labels.kind' },
  { key: 'reads', ...FIRESTORE, metric: 'firestore.googleapis.com/document/read_ops_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'writes', ...FIRESTORE, metric: 'firestore.googleapis.com/document/write_ops_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'deletes', ...FIRESTORE, metric: 'firestore.googleapis.com/document/delete_ops_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300 },
  { key: 'calls', ...FIRESTORE, metric: 'firestore.googleapis.com/api/request_count', shape: 'sum', aligner: 'ALIGN_DELTA', period: 300, by: 'metric.labels.response_code' },
  { key: 'connections', ...FIRESTORE, metric: 'firestore.googleapis.com/network/active_connections', shape: 'gauge', aligner: 'ALIGN_MAX', period: 300 },
  { key: 'uptime', kind: 'uptime', resourceType: 'uptime_url', identity: ['metric.labels.check_id', 'resource.labels.host'], metric: 'monitoring.googleapis.com/uptime_check/check_passed', shape: 'gauge', aligner: 'ALIGN_FRACTION_TRUE', period: 300 },
];

export const METRIC_KEYS = METRICS.map((spec) => spec.key);
export const metricsOf = (kind: ResourceKind) => METRICS.filter((spec) => spec.kind === kind);

/** The slowest of these becomes visible up to four minutes after it is sampled. */
export const INGEST_DELAY_MS = 6 * 60_000;
/** How long Google keeps these metrics at the detail read here (its quotas page: six weeks). */
export const GOOGLE_RETENTION_DAYS = 42;
