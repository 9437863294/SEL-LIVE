#!/usr/bin/env node
/**
 * Audit coverage scan for Application Update Status › Coverage.
 *
 * For every page of the app, follows its imports (and the /api routes its code calls) through the
 * feature code and answers two questions:
 *
 *   writes — does anything it reaches change data? (browser Firestore writes; server routes that
 *            write with the Admin SDK)
 *   logs   — does anything it reaches write to the audit trail? (useActivityLogger,
 *            logUserActivity, activityLogDoc, logServerActivity, Bill Tracking's logActivity…)
 *
 * A page that writes but does not log is "pending integration". The collections such pages write are
 * the "unmapped collections". It is a static reading of the code, so it can be wrong both ways —
 * a shared component that logs one action counts for every page using it — which the Coverage page
 * says beside the figures.
 *
 * Infrastructure the whole app shares (sign-in, the shell, notifications, the UI kit) is not
 * followed: every page reaches it, and it would make every page look like it writes and logs.
 *
 *   node tools/audit-coverage/scan.mjs            writes src/lib/audit/audit-coverage-manifest.json
 *   node tools/audit-coverage/scan.mjs --check    exits 1 if the manifest is out of date
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = path.join(root, 'src');
const appDir = path.join(src, 'app');
const out = path.join(src, 'lib', 'audit', 'audit-coverage-manifest.json');

/** Not followed: shared by every page, or the audit machinery itself. */
const INFRA = [
  'components/ui/', 'components/auth/', 'components/app/', 'components/navigation/', 'components/theme/',
  'components/notifications/', 'components/effects/', 'context/', 'lib/firebase', 'lib/notifications',
  'lib/utils', 'lib/types', 'lib/permissions', 'lib/access-control', 'lib/access-permissions', 'lib/appearance/',
  'hooks/useAuthorization', 'hooks/use-company-profile', 'hooks/use-back-navigation', 'lib/audit/',
  'components/shared/module-shell', 'components/shared/page-header', 'components/application-update-status/',
  'lib/push', 'lib/chat-push', 'lib/view-as',
];
/** Reaching one of these means the page logs. */
const LOGGERS = [
  'lib/activity-logger.ts', 'lib/activity-logger-server.ts', 'hooks/useActivityLogger.ts',
  'lib/recurring-payments-activity.ts', 'lib/subcontractors-activity.ts',
];
const LOG_CALL = /\b(useActivityLogger|logUserActivity|activityLogDoc|logServerActivity|logActivityTx|logActivity|afterAudit|auditLogDoc)\s*\(/;
const CLIENT_WRITE = /\b(addDoc|setDoc|updateDoc|deleteDoc|writeBatch|runTransaction)\s*\(/;
const SERVER_WRITE = /\.(set|update|delete|create|add)\(\s*[{\w]/;
const SERVER_DB = /getFirebaseAdminFirestore|firebase-admin\/firestore/;
const COLLECTION_LITERAL = /\b(?:collection|doc)\(\s*(?:db|firestore|getFirebaseAdminFirestore\(\))\s*,\s*['"`]([A-Za-z0-9_]+)['"`]/g;
const ADMIN_COLLECTION = /\.collection\(\s*['"`]([A-Za-z0-9_]+)['"`]\s*\)/g;
const API_LITERAL = /['"`](\/api\/[A-Za-z0-9_\-/[\]]+)/g;
const IMPORT = /(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

const rel = (file) => path.relative(src, file).split(path.sep).join('/');
const isInfra = (file) => INFRA.some((prefix) => rel(file).startsWith(prefix));
const isLogger = (file) => LOGGERS.includes(rel(file));

const exts = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const resolveFile = (base) => {
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  for (const ext of exts) if (fs.existsSync(base + ext)) return base + ext;
  for (const ext of exts) if (fs.existsSync(path.join(base, `index${ext}`))) return path.join(base, `index${ext}`);
  return null;
};
const resolveImport = (from, spec) => {
  if (spec.startsWith('@/')) return resolveFile(path.join(src, spec.slice(2)));
  if (spec.startsWith('.')) return resolveFile(path.resolve(path.dirname(from), spec));
  return null;
};

/** /api/... → its route file, dynamic segments matched by any [param] folder. */
const apiRoutes = [];
const walk = (dir, visit) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else visit(full);
  }
};
walk(path.join(appDir, 'api'), (file) => {
  if (/route\.(ts|js)$/.test(file)) {
    const segments = rel(path.dirname(file)).replace(/^app\//, '').split('/');
    apiRoutes.push({ file, segments });
  }
});
const resolveApi = (url) => {
  const segments = url.split('?')[0].replace(/\/+$/, '').slice(1).split('/');
  const match = apiRoutes.find((route) =>
    route.segments.length === segments.length && route.segments.every((s, i) => s === segments[i] || /^\[.*\]$/.test(s) || /^\[/.test(segments[i] ?? '')));
  return match?.file ?? null;
};

const facts = new Map();
const factsOf = (file) => {
  if (facts.has(file)) return facts.get(file);
  const text = fs.readFileSync(file, 'utf8');
  const server = SERVER_DB.test(text);
  const collections = new Set();
  for (const m of text.matchAll(COLLECTION_LITERAL)) collections.add(m[1]);
  if (server) for (const m of text.matchAll(ADMIN_COLLECTION)) collections.add(m[1]);
  const writes = CLIENT_WRITE.test(text) || (server && SERVER_WRITE.test(text));
  const imports = [];
  for (const m of text.matchAll(IMPORT)) {
    const target = resolveImport(file, m[1] ?? m[2]);
    if (target) imports.push(target);
  }
  for (const m of text.matchAll(API_LITERAL)) {
    const target = resolveApi(m[1]);
    if (target) imports.push(target);
  }
  const value = { writes, logs: LOG_CALL.test(text), collections: writes ? [...collections] : [], imports };
  facts.set(file, value);
  return value;
};

const closure = (entry) => {
  const seen = new Set();
  const stack = [entry];
  let writes = false;
  let logs = false;
  const collections = new Set();
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (isLogger(file)) {
      logs = true;
      continue;
    }
    if (file !== entry && isInfra(file)) continue;
    const f = factsOf(file);
    if (f.writes) {
      writes = true;
      f.collections.forEach((c) => collections.add(c));
    }
    if (f.logs) logs = true;
    stack.push(...f.imports);
  }
  return { writes, logs, collections: [...collections].sort(), files: seen.size };
};

const pages = [];
walk(appDir, (file) => {
  if (!/[\\/]page\.(tsx|ts|jsx|js)$/.test(file)) return;
  const dir = rel(path.dirname(file)).replace(/^app\/?/, '');
  if (dir.startsWith('api')) return;
  const route = `/${dir
    .split('/')
    .filter((s) => s && !/^\(.*\)$/.test(s))
    .map((s) => (/^\[.*\]$/.test(s) ? '[id]' : s))
    .join('/')}`.replace(/\/$/, '') || '/';
  const result = closure(file);
  pages.push({ route, file: rel(file), writes: result.writes, logs: result.logs, collections: result.collections });
});
pages.sort((a, b) => a.route.localeCompare(b.route));

const manifest = {
  generatedBy: 'tools/audit-coverage/scan.mjs',
  pages,
};
const json = `${JSON.stringify(manifest, null, 1)}\n`;

if (process.argv.includes('--check')) {
  const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  if (current !== json) {
    console.error('The audit coverage manifest is out of date. Run: node tools/audit-coverage/scan.mjs');
    process.exit(1);
  }
  console.log('The audit coverage manifest is up to date.');
} else {
  fs.writeFileSync(out, json);
  const writes = pages.filter((p) => p.writes);
  console.log(`${pages.length} pages; ${writes.length} change data; ${writes.filter((p) => p.logs).length} of those log; ${writes.filter((p) => !p.logs).length} pending.`);
}
