// An approval request that nobody can act on is given to somebody, on a database in memory.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { meanwhile, read, reset } from './helpers/browser-firestore.mjs';

const helper = new URL('./helpers/browser-firestore.mjs', import.meta.url).href;
const STUBS = {
  'firebase/firestore': `export * from ${JSON.stringify(helper)};`,
  // The people of a stage are worked out from the workflow, the project and the value elsewhere.
  '@/lib/workflow-utils': `
    export const getAssigneeForStep = async (step, record) => { globalThis.__asked = { step: step.id, ...record }; return step.assignedTo ?? []; };
    export const calculateDeadline = async () => { if (globalThis.__noHours) throw new Error('no working hours'); return new Date('2026-12-26T10:00:00Z'); };`,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `assign-stub:${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('assign-stub:')) return { format: 'module', source: STUBS[url.slice(12)], shortCircuit: true };
    if (url.endsWith('/src/lib/firebase.ts')) throw new Error('A test must never open the real database.');
    return nextLoad(url, context);
  },
});

const { assignRequest } = await import('../src/lib/project-management-request-assign.ts');

const PLACE = 'projects/gp/poIssueApprovals/a1';
const STEPS = [
  { id: '1', name: 'Commercial Review', assignedTo: [] },
  { id: '2', name: 'Issue Approval', assignedTo: ['u-head'] },
];
const people = [{ id: 'u-asha', name: 'Asha' }, { id: 'u-head', name: 'Hari' }];
const stuck = { status: 'Pending', currentStepIndex: 0, currentStepName: 'Commercial Review', assignees: [], deadline: null, actionLogs: [] };
const assign = (over = {}) =>
  assignRequest({
    projectId: 'gp',
    collection: 'poIssueApprovals',
    request: { id: 'a1', ...stuck },
    amount: 5000,
    steps: STEPS,
    choice: { stageId: '1', personId: 'u-asha', reason: 'On leave' },
    people,
    actor: { id: 'u-admin', name: 'Admin' },
    ...over,
  });

beforeEach(() => {
  globalThis.__noHours = false;
  reset({ [PLACE]: stuck });
});

test('one person gets it, at the same stage, with the reason in the history', async () => {
  assert.deepEqual(await assign(), { stageName: 'Commercial Review' });
  const stored = read(PLACE);
  assert.deepEqual(stored.assignees, ['u-asha']);
  assert.equal(stored.status, 'Pending');
  assert.equal(stored.currentStepIndex, 0);
  assert.equal(stored.currentStepName, 'Commercial Review');
  assert.equal('currentStepId' in stored, false);
  assert.ok(stored.deadline);
  assert.equal(stored.actionLogs.length, 1);
  const { action, comment, userId, stepName } = stored.actionLogs[0];
  assert.deepEqual({ action, comment, userId, stepName }, {
    action: 'Assigned',
    comment: 'Given to Asha. Reason: On leave',
    userId: 'u-admin',
    stepName: 'Commercial Review',
  });
});

test('the people of the stage get it when no person is named, worked out from the project and the value', async () => {
  const atSecond = { ...stuck, status: 'In Progress', currentStepIndex: 1, currentStepId: '2', currentStepName: 'Issue Approval' };
  reset({ [PLACE]: atSecond });
  await assign({ request: { id: 'a1', ...atSecond }, choice: { stageId: '2', personId: '', reason: 'Approver added' } });
  assert.deepEqual(globalThis.__asked, { step: '2', projectId: 'gp', departmentId: '', amount: 5000 });
  assert.deepEqual(read(PLACE).assignees, ['u-head']);
  assert.equal(read(PLACE).currentStepId, '2');
});

test('nothing is saved when the stage still has nobody', async () => {
  await assert.rejects(assign({ choice: { stageId: '1', personId: '', reason: 'x' } }), /Nobody is set for Commercial Review/);
  assert.deepEqual(read(PLACE), stuck);
});

test('it is refused once somebody else has dealt with it, or it is gone', async () => {
  meanwhile(() => reset({ [PLACE]: { ...stuck, assignees: ['u-head'] } }));
  await assert.rejects(assign(), /Somebody has dealt with this request since/);
  assert.deepEqual(read(PLACE).assignees, ['u-head']);
  reset({});
  await assert.rejects(assign(), /no longer there/);
});

test('without working hours it carries no time limit', async () => {
  globalThis.__noHours = true;
  await assign();
  assert.equal(read(PLACE).deadline, null);
});
