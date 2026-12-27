// The daily insurance job on the server's own clock (UTC), where "midnight in India" is the evening before.
process.env.TZ = 'UTC';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { FakeFirestore } from './helpers/fake-firestore.mjs';

// The deadline and the assignee come from the working-hours settings through the real Admin SDK; not this test's subject.
registerHooks({
  resolve: (specifier, context, next) => (specifier === '@/lib/workflow-utils' ? { url: 'stub-local:workflow-utils', shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === 'stub-local:workflow-utils' ? {
    format: 'module', shortCircuit: true,
    source: `export const calculateDeadline = async (from) => new Date(from.getTime() + 86400000);
             export const getAssigneeForStep = async (step) => step.assignedTo.filter(Boolean);`,
  } : next(url, context)),
});
const { runInsuranceDaily } = await import('../src/lib/insurance-daily-server.ts');
const { GET } = await import('../src/app/api/insurance/reminders/route.ts');

/** As the forms store a date. */
const india = (day) => new Date(`${day}T00:00:00+05:30`);
/** 08:30 in India on 27 December. */
const MORNING = new Date('2026-12-27T03:00:00Z');
const STEP = { id: 's1', name: 'Document Verification', tat: 24, assignmentType: 'User-based', assignedTo: ['u1', ''], actions: ['Approve'], upload: 'Optional', notifyUserIds: ['u9'] };

let db;
beforeEach(() => {
  db = globalThis.__db = new FakeFirestore();
  globalThis.__notices = [];
  globalThis.__sentKeys = new Set();
  globalThis.__logs = [];
  db.seed('workflows', 'insurance-workflow', { steps: [STEP] });
  db.seed('insuranceSettings', 'reminders', { books: { personal: { userIds: ['p1'] }, project: { userIds: ['p2'] }, licence: { userIds: ['p3'] } } });
  db.seed('insuredAssets', 'a1', { type: 'Project', projectId: 'pr1', name: 'Site Sample' });
  db.seed('project_insurance_policies', 'fire', { assetId: 'a1', assetName: 'Site Sample', policy_no: 'FIRE-1', insurance_company: 'NIA', policy_category: 'Fire', premium: 500, status: 'Active', insured_until: india('2027-01-26') });
  db.seed('insuranceLicences', 'lab', { licence_type: 'Labour Licence', licence_no: 'CLRA-1', scope_type: 'Project', scope_id: 'pr1', scope_name: 'Site Sample', status: 'Active', valid_until: india('2026-12-26'), renew_before_days: 60 });
});

test('dates are read as days in India: due in exactly 30 days, and expired yesterday', async () => {
  const result = await runInsuranceDaily(MORNING);
  assert.equal(result.date, '2026-12-27');
  assert.deepEqual(result.problems, []);
  const reminders = globalThis.__notices.filter((n) => n.type === 'insurance_reminder');
  assert.deepEqual(reminders.map((n) => [n.title, n.userIds, n.link]), [
    ['Fire of Site Sample expires in 30 days', ['p2'], '/insurance/project/policy/fire'],
    ['Labour Licence for Site Sample expired 1 day ago', ['p3'], '/insurance/licences/lab'],
  ]);
});

test('raises the tasks My Tasks would, under the same key, and tells whoever has them', async () => {
  const result = await runInsuranceDaily(MORNING);
  assert.equal(result.tasksRaised, 2);
  const task = db.read('insuranceTasks', 'fire-2027-01-26');
  assert.equal(task.uniqueCheckId, 'fire-2027-01-26', 'the day in India, not the evening before it');
  assert.equal(task.dueDate.ms, india('2027-01-26').getTime());
  assert.deepEqual([task.policyKind, task.projectId, task.assignees, task.currentStepId, task.history], ['project', 'pr1', ['u1'], 's1', []]);
  assert.equal(db.read('insuranceTasks', 'lab-licence-2026-12-26').taskType, 'Licence Renewal');
  const told = globalThis.__notices.filter((n) => n.type === 'step_entry');
  assert.deepEqual(told.map((n) => n.userIds), [['u1', 'u9'], ['u1', 'u9']]);
});

test('a second run the same day sends and raises nothing', async () => {
  await runInsuranceDaily(MORNING);
  const sent = globalThis.__notices.length;
  const again = await runInsuranceDaily(new Date(MORNING.getTime() + 3_600_000));
  assert.deepEqual([again.reminders, again.tasksRaised, again.tasksClosed], [0, 0, 0]);
  assert.equal(globalThis.__notices.length, sent);
});

test('a task whose policy was renewed or deleted is closed, with the reason', async () => {
  const open = { status: 'Pending', assignees: ['u1'], currentStage: 'Document Verification', currentStepId: 's1', history: [], taskType: 'Premium Due', policyKind: 'project' };
  db.seed('insuranceTasks', 'old', { ...open, policyId: 'fire', uniqueCheckId: 'fire-2026-01-26', dueDate: india('2026-01-26') });
  db.seed('insuranceTasks', 'gone', { ...open, policyId: 'nothing', uniqueCheckId: 'nothing-2026-01-26', dueDate: india('2026-01-26') });
  const result = await runInsuranceDaily(MORNING);
  assert.equal(result.tasksClosed, 2);
  const old = db.read('insuranceTasks', 'old');
  assert.deepEqual([old.status, old.assignees, old.currentStepId], ['Completed', [], null]);
  assert.match(old.history[0].comment, /Cover now runs to 26 Jan 2027/);
  assert.match(db.read('insuranceTasks', 'gone').history[0].comment, /deleted/);
});

test('no workflow, tasks switched off, or nobody assigned: the reminders still go out', async () => {
  db.seed('workflows', 'insurance-workflow', { steps: [] });
  let result = await runInsuranceDaily(MORNING);
  assert.equal(result.reminders, 2);
  assert.match(result.problems[0], /not set up/);

  db.seed('workflows', 'insurance-workflow', { steps: [{ ...STEP, assignedTo: ['', ''] }] });
  result = await runInsuranceDaily(MORNING);
  assert.deepEqual(result.unassigned, ['FIRE-1', 'CLRA-1']);

  db.seed('insuranceSettings', 'reminders', { raiseTasks: false });
  db.seed('workflows', 'insurance-workflow', { steps: [STEP] });
  result = await runInsuranceDaily(MORNING);
  assert.equal(result.tasksRaised, 0);
});

test('the route refuses a call without the secret, and refuses everybody while none is set', async () => {
  const call = (authorization) => GET(new Request('http://x/api/insurance/reminders', { headers: authorization ? { authorization } : {} }));
  delete process.env.CRON_SECRET;
  assert.equal((await call('Bearer x')).status, 503);
  process.env.CRON_SECRET = 'test-secret';
  assert.equal((await call()).status, 401);
  assert.equal((await call('Bearer wrong')).status, 401);
  assert.equal(globalThis.__notices.length, 0);
  const ok = await call('Bearer test-secret');
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ok, true);
  delete process.env.CRON_SECRET;
});
