/**
 * Writes `src/lib/server-monitoring/ops/known-jobs.ts`: every scheduled job of
 * `scripts/setup-cloud-scheduler.sh`, and every route that a schedule can call with how it is protected.
 * Run `npm run server-monitoring:jobs` after adding a job; a test fails while the list is out of date.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const api = join(root, 'src', 'app', 'api');

function* routes(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) yield* routes(join(folder, entry.name));
    else if (entry.name === 'route.ts') yield join(folder, entry.name);
  }
}

/** closed: refuses without the secret. open: lets everybody in while none is set. none: does not ask. */
function protectionOf(text) {
  if (/cronAuthorised\(|authoriseWorker|workerAuthor/i.test(text)) return 'closed';
  if (!/CRON_SECRET/.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))) return /mail-hub\/config/.test(text) ? 'closed' : 'none';
  return /status:\s*503/.test(text) ? 'closed' : 'open';
}

export function build() {
  const script = readFileSync(join(root, 'scripts', 'setup-cloud-scheduler.sh'), 'utf8');
  const jobs = [...script.matchAll(/^\s*"([a-z0-9-]+)\|(\/api\/[^|]+)\|([^"]+)"/gm)].map(([, name, path, schedule]) => ({ name, path, schedule }));
  const found = [];
  for (const file of routes(api)) {
    const path = `/api/${relative(api, dirname(file)).replaceAll('\\', '/')}`;
    const text = readFileSync(file, 'utf8');
    const called = jobs.some((job) => job.path === path || (path.endsWith('/[job]') && job.path.startsWith(path.slice(0, -5))));
    if (called || /\/cron(\/|$)/.test(path) || /CRON_SECRET/.test(text)) found.push({ path, protection: protectionOf(text) });
  }
  found.sort((a, b) => a.path.localeCompare(b.path));
  const line = (item) => `  { ${Object.entries(item).map(([key, value]) => `${key}: '${value}'`).join(', ')} },`;
  return `/** Written by scripts/server-monitoring-jobs.mjs from the scheduler script and the routes. Do not edit. */

export interface KnownJob {
  name: string;
  path: string;
  schedule: string;
}
/** closed: refuses a call without the secret. open: lets everybody in while CRON_SECRET is not set. none: never asks. */
export type Protection = 'closed' | 'open' | 'none';

export const KNOWN_JOBS: readonly KnownJob[] = [
${jobs.map(line).join('\n')}
];
export const JOB_ROUTES: ReadonlyArray<{ path: string; protection: Protection }> = [
${found.map(line).join('\n')}
];
`;
}
export const TARGET = join(root, 'src', 'lib', 'server-monitoring', 'ops', 'known-jobs.ts');
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeFileSync(TARGET, build());
