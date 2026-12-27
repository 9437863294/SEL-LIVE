import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORRECTION_ACTION, FINISHING_ACTIONS, STEP_ACTIONS, staleTaskReason, taskCandidates, taskMove, workflowProblems,
} from '../src/lib/insurance-tasks.ts';

const at = (day) => new Date(`${day}T10:00:00`);
const NOW = at('2026-12-27');
const books = (over = {}) => ({ personal: [], project: [], licences: [], projectOfAsset: () => '', ...over });
const life = { id: 'L', policy_no: 'LIC-1', insured_person: 'Asha Sample', policy_category: 'Life', payment_type: 'Yearly', premium: 1200, sum_insured: 90000, due_date: at('2027-01-05'), date_of_maturity: at('2040-01-01') };
const fire = { id: 'F', assetId: 'a1', assetName: 'Godown Sample', policy_no: 'FIRE-1', policy_category: 'Fire', premium: 5000, status: 'Active', insured_until: at('2027-01-10') };
const labour = { id: 'W', licence_type: 'Labour Licence', licence_no: 'CLRA/7', scope_type: 'Project', scope_id: 'p9', scope_name: 'Site Sample', status: 'Active', valid_until: at('2027-02-10'), renew_before_days: 60, licence_fee: 750 };

test('a task for what is due in each book, with its own key and kind', () => {
  const found = taskCandidates(books({ personal: [life], project: [fire], licences: [labour], projectOfAsset: (id) => (id === 'a1' ? 'p1' : '') }), NOW);
  assert.deepEqual(found.map((c) => [c.checkId, c.taskType, c.policyKind, c.amount, c.projectId]), [
    ['L-2027-01-05', 'Premium Due', 'personal', 1200, ''],
    ['F-2027-01-10', 'Premium Due', 'project', 5000, 'p1'],
    ['W-licence-2027-02-10', 'Licence Renewal', 'licence', 750, 'p9'],
  ]);
  assert.equal(found[2].insuredPerson, 'Labour Licence · Site Sample');
});

test('nothing for what is not due, retired, applied for, or marked expired by hand', () => {
  const quiet = books({
    personal: [{ ...life, due_date: at('2027-06-01') }, { ...life, id: 'S', status: 'Surrendered' }],
    project: [{ ...fire, status: 'Not Required' }, { ...fire, status: 'Close' }, { ...fire, status: 'Expired' }, { ...fire, insured_until: at('2027-06-01') }],
    licences: [{ ...labour, valid_until: at('2027-06-01') }, { ...labour, no_expiry: true }, { ...labour, application: { applied_on: at('2026-12-20') } }, { ...labour, status: 'Surrendered' }],
  });
  assert.deepEqual(taskCandidates(quiet, NOW), []);
});

test('a policy saved without a status is a live one', () => {
  assert.equal(taskCandidates(books({ project: [{ ...fire, status: undefined }] }), NOW).length, 1);
});

test('an open task is stale once its record is gone, closed or on another date', () => {
  const records = { personal: new Map([['L', life]]), project: new Map([['F', fire]]), licence: new Map([['W', labour]]) };
  const task = (over) => ({ policyId: 'L', policyKind: 'personal', taskType: 'Premium Due', dueDate: at('2027-01-05'), ...over });
  assert.equal(staleTaskReason(task(), records), null);
  assert.match(staleTaskReason(task({ dueDate: at('2026-01-05') }), records), /now due on 05 Jan 2027/);
  assert.match(staleTaskReason(task({ policyId: 'gone' }), records), /deleted/);
  assert.match(staleTaskReason(task(), { ...records, personal: new Map([['L', { ...life, status: 'Surrendered' }]]) }), /surrendered/);
  assert.equal(staleTaskReason(task({ taskType: 'Maturity Due', dueDate: at('2040-01-01') }), records), null, 'an unclaimed maturity stays open however old');
  assert.equal(staleTaskReason(task({ policyId: 'F', policyKind: 'project', dueDate: at('2027-01-10') }), records), null);
  assert.match(staleTaskReason(task({ policyId: 'F', policyKind: 'project', dueDate: at('2026-01-10') }), records), /Cover now runs to 10 Jan 2027/);
  assert.equal(staleTaskReason(task({ policyId: 'W', policyKind: 'licence', dueDate: at('2027-02-10') }), records), null);
  assert.match(staleTaskReason(task({ policyId: 'W', policyKind: 'licence', dueDate: at('2027-02-10') }), { ...records, licence: new Map([['W', { ...labour, no_expiry: true }]]) }), /does not expire/);
});

test('a licence task closes once the renewal is applied for in time, and not when it is applied for late', () => {
  const task = { policyId: 'W', policyKind: 'licence', taskType: 'Licence Renewal', dueDate: at('2027-02-10') };
  const having = (applied_on) => ({ licence: new Map([['W', { ...labour, application: { applied_on } }]]) });
  assert.match(staleTaskReason(task, having(at('2026-12-20'))), /applied for on 20 Dec 2026/);
  assert.equal(staleTaskReason(task, having(at('2027-02-11'))), null);
});

test('a book that could not be read closes nothing', () => {
  assert.equal(staleTaskReason({ policyId: 'W', policyKind: 'licence', taskType: 'Licence Renewal', dueDate: at('2027-02-10') }, { personal: new Map() }), null);
  assert.equal(staleTaskReason({ policyId: 'x', taskType: 'Premium Due', dueDate: at('2027-02-10') }, {}), null);
});

const step = (id, actions = ['Approve'], over = {}) => ({ id, name: `Step ${id}`, tat: 8, upload: 'Optional', assignmentType: 'User-based', assignedTo: ['u1'], actions, ...over });

test('every action the settings offer does something', () => {
  const steps = [step('a'), step('b'), step('c')];
  for (const action of ['Approve', 'Verify', 'Complete']) assert.deepEqual(taskMove(steps, 'a', action), { to: 'next', step: steps[1] }, action);
  assert.deepEqual(taskMove(steps, 'c', 'Complete'), { to: 'done' });
  assert.deepEqual(taskMove(steps, 'b', 'Reject'), { to: 'rejected' });
  assert.deepEqual(taskMove(steps, 'b', CORRECTION_ACTION), { to: 'back', step: steps[0] });
  assert.deepEqual(taskMove(steps, 'a', CORRECTION_ACTION), { to: 'back', step: steps[0] }, 'the first step corrects its own');
  assert.deepEqual(taskMove(steps, 'a', 'Something else'), { to: 'stay' });
  assert.equal(taskMove(steps, 'removed', 'Approve'), null, 'the step was taken out of the workflow');
  assert.ok(STEP_ACTIONS.filter((a) => a !== 'Reject' && a !== CORRECTION_ACTION).every((a) => FINISHING_ACTIONS.includes(a)));
});

test('a workflow that could not run says why', () => {
  assert.deepEqual(workflowProblems([step('a'), step('b', ['Verify', 'Reject'])]), []);
  assert.equal(workflowProblems([]).length, 1);
  assert.match(workflowProblems([step('a', ['Reject'])])[0], /Approve, Verify or Complete/);
  assert.match(workflowProblems([step('a', ['Approve'], { assignedTo: ['', ''] })])[0], /not assigned/);
  assert.match(workflowProblems([step('a', ['Approve'], { assignmentType: 'Project-based', assignedTo: {} })])[0], /not assigned/);
  assert.deepEqual(workflowProblems([step('a', ['Approve'], { assignmentType: 'Amount-based', assignedTo: [{ id: 'x', type: 'Above', amount1: 0, userId: 'u2' }] })]), []);
});
