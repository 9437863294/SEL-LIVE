import test from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE_SOURCES } from '../src/lib/app-data/sources/people.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(PEOPLE_SOURCES);

const source = (id) => PEOPLE_SOURCES.find((entry) => entry.id === id);
const india = (date) => new Date(`${date}T00:00:00+05:30`);
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));
const ids = (rows) => rows?.map((row) => row.id).sort() ?? null;
/** The ids of the rows a person sees; null when they may not ask. */
const sees = async (id, docs, permissions, over) => ids(await seen(source(id), viewer(permissions, over), reader(docs)));

/* ── E-Approval ── */

const step = (approvalId, over) => ({ approvalId, status: 'Active', assignment: { kind: 'User', userId: 'boss', userName: 'Meera Sample', designation: 'Finance Manager' }, startedAt: '2026-12-21T05:00:00.000Z', ...over });
const APPROVALS = {
  'users/u1': { role: 'Default', employeeId: '11' },
  'users/title': { role: 'Default', employeeNo: 'E22' },
  'employees/x1': { employeeId: '22', employeeNo: 'E22', designation: 'Site Engineer' },
  'departments/fin': { name: 'Finance', head: 'fin-head' },
  'departments/hr': { name: 'HR', head: 'hr-head' },
  'eApprovalDepartmentRouting/hr': { departmentId: 'hr', memberUserIds: ['hr-member'] },
  'eApprovalDepartmentRouting/old': { departmentId: 'fin', memberUserIds: ['was-fin'], active: false },
  'eApprovalProjectRouting/p1': { projectId: 'p1', roleHolders: [{ role: 'Site In-Charge', userId: 'site' }] },
  'eApprovalDelegations/d1': { fromUserId: 'boss', toUserId: 'cover', fromDate: '2020-01-01' },
  'eApprovalDelegations/d2': { fromUserId: 'boss', toUserId: 'was-cover', fromDate: '2020-01-01', toDate: '2020-01-31' },
  'eApprovalRequests/laptop': { referenceNo: 'EA/FIN/2026-27/00125', subject: 'Laptops', approvalTypeName: 'Purchase', requesterId: 'asker', requesterName: 'Asha Sample', departmentId: 'fin', departmentName: 'Finance', amount: 90000, status: 'Pending Approval', currentStepName: 'Finance check', currentDueAt: '2026-12-24T05:00:00.000Z', submittedAt: '2026-12-20T05:00:00.000Z', ccUserIds: ['copied'], participantUserIds: ['copied'] },
  'eApprovalSteps/l1': step('laptop', { status: 'Completed', actedByUserId: 'past', assignment: { kind: 'Department', departmentId: 'hr', departmentName: 'HR' } }),
  'eApprovalSteps/l2': step('laptop'),
  'eApprovalSteps/l3': step('laptop', { status: 'Pending', assignment: { kind: 'Project', projectId: 'p1', projectName: 'Depot Sample' }, startedAt: null }),
  'eApprovalSteps/l4': step('laptop', { status: 'Pending', assignment: { kind: 'Designation', designation: 'Site Engineer' }, startedAt: null }),
  'eApprovalRequests/secret': { subject: 'Warning letter', requesterId: 'asker', departmentId: 'hr', status: 'On Hold', confidential: true, currentStepName: 'HOD' },
  'eApprovalSteps/s1': step('secret', { status: 'On Hold', startedAt: '2026-12-10T05:00:00.000Z', pausedAt: '2026-12-16T05:00:00.000Z' }),
  'eApprovalRequests/back': { subject: 'Returned one', requesterId: 'asker', requesterName: 'Asha Sample', departmentId: 'fin', status: 'Returned' },
  'eApprovalRequests/draft': { subject: 'Not sent yet', requesterId: 'asker', departmentId: 'fin', status: 'Draft', participantUserIds: ['copied'] },
  'eApprovalRequests/done': { subject: 'Done', requesterId: 'asker', departmentId: 'fin', status: 'Approved', amount: 10, approvedAmount: 8, completedAt: '2026-12-01T05:00:00.000Z' },
  'eApprovalRequests/gone': { subject: 'Deleted', requesterId: 'asker', status: 'Approved', isDeleted: true },
  'eApprovalRequests/else': { organizationId: 'other', subject: 'Another company', requesterId: 'asker', status: 'Approved' },
};
const EA = { 'E-Approval': ['View Module'] };
const eaSees = (userId, requests = []) => sees('approval_requests', APPROVALS, { ...EA, 'E-Approval.Requests': requests }, { userId });

test('an approval: who has it, since when, and by when', async () => {
  const at = values(await seen(source('approval_requests'), viewer({ ...EA, 'E-Approval.Requests': ['View All', 'View Confidential'] }), reader(APPROVALS)));
  assert.deepEqual(Object.keys(at).sort(), ['back', 'done', 'laptop', 'secret'], 'no draft of somebody else, no deleted one, no other company');
  assert.deepEqual(at.laptop.waiting_with, ['Meera Sample (Finance Manager)']);
  assert.equal(at.laptop.waiting_since, '2026-12-21');
  assert.equal(at.laptop.days_waiting, 5);
  assert.equal(at.laptop.days_left, -2);
  assert.equal(at.laptop.open, true);
  assert.equal(at.secret.waiting_since, '2026-12-16', 'a held file waits since it was held');
  assert.deepEqual(at.back.waiting_with, ['Asha Sample'], 'a returned file is with its requester');
  assert.equal(at.done.open, false);
  assert.equal(at.done.waiting_with, undefined);
  assert.equal(at.done.approved_amount, 8);
});

test('an approval is seen by the people on it, and by department or all with the right', async () => {
  assert.equal(await sees('approval_requests', APPROVALS, { 'E-Approval.Requests': ['View All'] }), null, 'closed without the module');
  assert.deepEqual(await eaSees('u1'), [], 'the module alone shows nothing of others');
  assert.deepEqual(await eaSees('asker'), ['back', 'done', 'draft', 'laptop', 'secret'], 'their own, drafts and confidential included');
  assert.deepEqual(await eaSees('copied'), ['laptop'], 'copied to them, but not while it is a draft');
  assert.deepEqual(await eaSees('past'), ['laptop'], 'somebody who acted on it before');
  assert.deepEqual(await eaSees('hr-member'), ['laptop'], 'a step addressed to their department');
  assert.deepEqual(await eaSees('site'), ['laptop'], 'a step addressed to their project');
  assert.deepEqual(await eaSees('title'), ['laptop'], 'a step addressed to their designation');
  assert.deepEqual(await eaSees('boss'), ['laptop', 'secret'], 'an approver of a confidential one');
  assert.deepEqual(await eaSees('cover'), ['laptop', 'secret'], 'standing in for the approver');
  assert.deepEqual(await eaSees('was-cover'), [], 'the cover has ended');
  assert.deepEqual(await eaSees('was-fin', ['View Department']), [], 'a switched-off routing gives nothing');
  assert.deepEqual(await eaSees('fin-head', ['View Department']), ['back', 'done', 'laptop'], 'their department only');
  assert.deepEqual(await eaSees('fin-head'), [], 'heading a department is not the right to read it');
  assert.deepEqual(await eaSees('hr-head', ['View Department']), ['laptop'], 'confidential stays closed to the department');
  assert.deepEqual(await eaSees('u1', ['View All']), ['back', 'done', 'laptop'], 'and to View All');
  assert.deepEqual(await eaSees('u1', ['View Confidential']), [], 'View Confidential alone opens nothing');
});

/* ── Office Hub ── */

const OFFICE = {
  'users/me': { name: 'Mira Sample', employeeNo: 'E5' },
  'users/org': { name: 'Omkar Sample' },
  'employees/x5': { employeeId: '5', employeeNo: 'E5', designation: 'Engineer', department: 'Civil' },
  'departments/civil': { name: 'Civil', head: 'civil-head' },
  'departments/audit': { name: 'Audit', head: 'Mira Sample' },
  'officeHubTeams/t1': { status: 'Active', leaderId: 'lead', memberUserIds: ['lead', 'mate'] },
  'officeHubTeams/t2': { status: 'Archived', leaderId: 'x', memberUserIds: ['was-mate'] },
  'officeHubMeetings/plan': { title: 'Planning', date: '2026-12-30', startTime: '10:00', endTime: '11:00', mode: 'Hybrid', location: 'Head office', room: 'Room 2', meetingUrl: 'https://meet.example/x', organizerId: 'org', organizerName: 'Omkar Sample', participantUserIds: ['org', 'guest'], departmentIds: ['civil'], teamIds: ['t1'], status: 'Scheduled' },
  'officeHubMeetings/held': { title: 'Audit review', date: '2026-12-20', mode: 'Online', onlinePlatform: 'Google Meet', organizerId: 'org', participantUserIds: ['org'], departmentIds: ['audit'], status: 'Completed' },
  'officeHubMeetings/draft': { title: 'Not sent', date: '2026-12-31', organizerId: 'org', participantUserIds: ['org', 'guest'], status: 'Draft' },
  'officeHubMeetings/gone': { title: 'Removed', organizerId: 'org', participantUserIds: ['guest'], isDeleted: true, status: 'Scheduled' },
  'officeHubTasks/t': { reference: 'TSK-1', title: 'Send drawings', assigneeId: 'doer', assigneeName: 'Dev Sample', createdBy: 'asked', createdByName: 'Asha Sample', watcherUserIds: ['watcher'], teamId: 't1', departmentId: 'civil', dueDate: '2026-12-24', status: 'In Progress', progress: 40 },
  'officeHubTasks/shut': { title: 'Old task', assigneeId: 'doer', dueDate: '2026-12-01', status: 'Completed' },
  'officeHubTasks/gone': { title: 'Removed', assigneeId: 'doer', status: 'Not Started', isDeleted: true },
  'officeHubActionItems/a': { reference: 'ACT-1', title: 'Share BOQ', responsibleUserId: 'doer', responsibleUserName: 'Dev Sample', meetingId: 'plan', meetingTitle: 'Planning', dueDate: '2026-12-28', status: 'Open', taskId: 't' },
  'officeHubActionItems/b': { title: 'From a removed meeting', responsibleTeamName: 'Team One', meetingId: 'gone', status: 'Completed' },
  'officeHubActionItems/gone': { title: 'Removed', responsibleUserId: 'doer', status: 'Open', isDeleted: true },
  'officeHubDecisions/d': { reference: 'DEC-1', title: 'Buy a crane', ownerId: 'owner', ownerName: 'Om Sample', createdBy: 'asked', departmentId: 'civil', meetingId: 'plan', decisionDate: '2026-12-10', dueDate: '2026-12-31', status: 'Open' },
  'officeHubDecisions/gone': { title: 'Removed', ownerId: 'owner', status: 'Open', isDeleted: true },
};
const OH = { 'Office Hub': ['View Module'] };
const ohSees = (id, userId, extra = {}) => sees(id, OFFICE, { ...OH, ...extra }, { userId });

test('Office Hub is closed without the module', async () => {
  for (const id of ['meetings', 'office_tasks', 'action_items', 'decisions']) assert.equal(await sees(id, OFFICE, {}, { userId: 'guest' }), null, id);
});

test('meetings: the time, the place, and the minutes', async () => {
  const at = values(await seen(source('meetings'), viewer({ 'Office Hub.Meetings': ['View All'] }), reader(OFFICE)));
  assert.deepEqual(Object.keys(at).sort(), ['held', 'plan'], 'View All does not open a draft or a removed one');
  assert.equal(at.plan.place, 'Head office, Room 2');
  assert.equal(at.plan.days_left, 4);
  assert.deepEqual(at.plan.departments, ['Civil']);
  assert.deepEqual(at.plan.invited, ['Omkar Sample'], 'an unknown id is not shown');
  assert.equal(at.held.minutes, 'Minutes due');
  assert.equal(at.held.days_left, undefined);
  assert.ok(!JSON.stringify(at).includes('meet.example'), 'no joining link');
});

test('meetings: the invited, the team, the department, and nobody else', async () => {
  assert.deepEqual(await ohSees('meetings', 'stranger'), []);
  assert.deepEqual(await ohSees('meetings', 'guest'), ['plan'], 'invited; a draft is not theirs yet');
  assert.deepEqual(await ohSees('meetings', 'org'), ['draft', 'held', 'plan'], 'the organiser');
  assert.deepEqual(await ohSees('meetings', 'mate'), [], 'the team needs View Team');
  assert.deepEqual(await ohSees('meetings', 'mate', { 'Office Hub.Meetings': ['View Team'] }), ['plan']);
  assert.deepEqual(await ohSees('meetings', 'was-mate', { 'Office Hub.Meetings': ['View Team'] }), [], 'an archived team');
  assert.deepEqual(await ohSees('meetings', 'civil-head'), ['plan'], 'the head of the department');
  assert.deepEqual(await ohSees('meetings', 'me'), [], 'the department needs View Department, and sharing a head\'s name gives nothing');
  assert.deepEqual(await ohSees('meetings', 'me', { 'Office Hub.Meetings': ['View Department'] }), ['plan'], 'their own department only');
});

test('tasks: assignee, raiser, watcher, team, department', async () => {
  const at = values(await seen(source('office_tasks'), viewer({ 'Office Hub.Tasks': ['View All'] }), reader(OFFICE)));
  assert.deepEqual(Object.keys(at).sort(), ['shut', 't']);
  assert.equal(at.t.days_left, -2);
  assert.equal(at.shut.open, false);
  assert.equal(at.shut.days_left, undefined);
  assert.deepEqual(await ohSees('office_tasks', 'stranger', { 'Office Hub.Tasks': ['View'] }), []);
  assert.deepEqual(await ohSees('office_tasks', 'doer'), ['shut', 't']);
  for (const userId of ['asked', 'watcher', 'mate', 'civil-head']) assert.deepEqual(await ohSees('office_tasks', userId), ['t'], userId);
  assert.deepEqual(await ohSees('office_tasks', 'was-mate'), []);
  assert.deepEqual(await ohSees('office_tasks', 'me'), []);
  assert.deepEqual(await ohSees('office_tasks', 'me', { 'Office Hub.Tasks': ['View Department'] }), ['t']);
});

test('action items: your own, those of a meeting you may open, or all with the right', async () => {
  const at = values(await seen(source('action_items'), viewer({ 'Office Hub.Meetings': ['View All'] }), reader(OFFICE)));
  assert.deepEqual(Object.keys(at).sort(), ['a', 'b']);
  assert.equal(at.a.days_left, 2);
  assert.equal(at.a.has_task, true);
  assert.equal(at.b.responsible, 'Team One');
  assert.deepEqual(await ohSees('action_items', 'stranger', { 'Office Hub.Action Items': ['View'] }), []);
  assert.deepEqual(await ohSees('action_items', 'doer'), ['a']);
  assert.deepEqual(await ohSees('action_items', 'guest'), ['a'], 'they were in the meeting');
  assert.deepEqual(await ohSees('action_items', 'u7', { 'Office Hub.Action Items': ['View', 'Edit'] }), ['a', 'b']);
});

test('decisions: the owner, the department and the meeting, with the register\'s right', async () => {
  const View = { 'Office Hub.Decisions': ['View'] };
  const at = values(await seen(source('decisions'), viewer({ ...OH, 'Office Hub.Decisions': ['View All'] }), reader(OFFICE)));
  assert.deepEqual(Object.keys(at), ['d']);
  assert.equal(at.d.days_left, 5);
  assert.deepEqual(await ohSees('decisions', 'owner'), ['d'], 'My Work shows them their own');
  assert.deepEqual(await ohSees('decisions', 'guest'), [], 'the register needs its right');
  for (const userId of ['guest', 'asked', 'me', 'civil-head']) assert.deepEqual(await ohSees('decisions', userId, View), ['d'], userId);
  assert.deepEqual(await ohSees('decisions', 'stranger', View), []);
});

/* ── HR & Recruitment ── */

const HR = 'HR & Recruitment';
const org = { organizationId: 'default' };
const RECRUITMENT = {
  'users/hod': { name: 'Hari Sample' },
  'users/panel': { name: 'Priya Sample' },
  'departments/civil': { name: 'Civil' },
  'projects/p1': { projectName: 'Depot Sample' },
  'hrRequirements/open': { ...org, requirementNumber: 'HR-REQ-1', designation: 'Site Engineer', departmentName: 'Civil', requestedQuantity: 5, cancelledPositions: 1, joinedCount: 1, offerAcceptedCount: 1, applicationCount: 7, status: 'PARTIALLY_FILLED', targetClosureDate: '2027-01-05', budget: { expectedCtc: 999 } },
  'hrRequirements/wait': { ...org, requirementNumber: 'HR-REQ-2', designation: 'Accountant', requestedQuantity: 1, status: 'PENDING_HOD_APPROVAL', currentApprovalStageLabel: 'HOD', pendingApproverIds: ['hod'] },
  'hrRequirements/past': { ...org, designation: 'Driver', requestedQuantity: 1, status: 'REJECTED', pendingApproverIds: ['hod'] },
  'hrRequirements/gone': { ...org, designation: 'Deleted', status: 'OPEN', isDeleted: true },
  'hrRequirements/else': { organizationId: 'other', designation: 'Another company', status: 'OPEN' },
  'candidates/c1': { ...org, candidateNumber: 'CAN-1', name: 'Kiran Sample', mobile: '9999999999', expectedCtc: 5 },
  'candidates/c2': { ...org, candidateNumber: 'CAN-2', name: 'Lata Sample', source: 'Employee Referral' },
  'candidates/c3': { ...org, name: 'Deleted', isDeleted: true },
  'candidateApplications/ap1': { ...org, candidateId: 'c1', candidateName: 'Kiran Sample', designation: 'Site Engineer', departmentId: 'civil', projectId: 'p1', requirementNumber: 'HR-REQ-1', stage: 'INTERVIEW_1', stageChangedAt: india('2026-12-22') },
  'candidateApplications/ap2': { ...org, candidateId: 'c1', candidateName: 'Kiran Sample', stage: 'REJECTED', exitReason: 'private' },
  'candidateApplications/ap3': { ...org, candidateId: 'c1', stage: 'NEW', isDeleted: true },
  'interviews/i1': { ...org, candidateName: 'Kiran Sample', round: 'HR Round', scheduledAt: '2026-12-29T23:00', durationMinutes: 30, mode: 'Video', interviewerIds: ['panel'], status: 'SCHEDULED', averageScore: 4 },
  'interviews/i2': { ...org, candidateName: 'Lata Sample', scheduledAt: '2026-12-01T10:00', interviewerIds: ['panel'], interviewerNames: ['Priya Sample'], status: 'CANCELLED' },
  'interviews/i3': { ...org, candidateName: 'Deleted', interviewerIds: ['panel'], status: 'SCHEDULED', isDeleted: true },
  'offers/o1': { ...org, offerNumber: 'OFF-1', candidateName: 'Kiran Sample', offeredCtc: 700000, status: 'SENT', sentAt: india('2026-12-20'), validUntil: '2026-12-25', joiningDate: '2027-01-15' },
  'offers/o2': { ...org, offerNumber: 'OFF-2', candidateName: 'Lata Sample', status: 'PENDING_APPROVAL', pendingApproverIds: ['hod'] },
  'offers/o3': { ...org, offerNumber: 'OFF-3', status: 'APPROVED', pendingApproverIds: ['hod'] },
  'offers/o4': { ...org, offerNumber: 'OFF-4', status: 'SENT', isDeleted: true },
  'joiningRecords/j1': { ...org, candidateName: 'Kiran Sample', ctc: 700000, plannedJoiningDate: '2026-12-20', revisedJoiningDate: '2026-12-31', status: 'POSTPONED' },
  'joiningRecords/j2': { ...org, candidateName: 'Lata Sample', plannedJoiningDate: '2026-12-01', actualJoiningDate: '2026-12-02', status: 'JOINED', employeeCode: 'E90' },
  'joiningRecords/j3': { ...org, candidateName: 'Deleted', status: 'CONFIRMED', isDeleted: true },
};
const hrSees = (id, pages, userId = 'u1') => sees(id, RECRUITMENT, { [HR]: ['View Module'], ...Object.fromEntries(pages.map((page) => [`${HR}.${page}`, ['View']])) }, { userId });
const hrAll = async (id, page) => values(await seen(source(id), viewer({ [HR]: ['View Module'], [`${HR}.${page}`]: ['View'] }), reader(RECRUITMENT)));

test('recruitment is closed without the module, whatever else is held', async () => {
  for (const id of ['manpower_requirements', 'candidates', 'interviews', 'job_offers', 'joinings']) {
    assert.equal(await sees(id, RECRUITMENT, { [`${HR}.Requirements`]: ['View'], [`${HR}.Candidates`]: ['View'], [`${HR}.Offers`]: ['View'] }, { userId: 'hod' }), null, id);
    assert.deepEqual(await hrSees(id, []), [], `${id}: the module alone shows nothing`);
  }
});

test('requirements: needed, filled, and who it waits with', async () => {
  const at = await hrAll('manpower_requirements', 'Requirements');
  assert.deepEqual(Object.keys(at).sort(), ['open', 'past', 'wait']);
  assert.deepEqual([at.open.needed, at.open.filled, at.open.to_fill, at.open.status, at.open.days_left], [4, 1, 3, 'Partially filled', 10]);
  assert.deepEqual(at.wait.waiting_with, ['Hari Sample']);
  assert.equal(at.wait.status, 'Pending HOD approval');
  assert.equal(at.past.waiting_with, undefined);
  assert.deepEqual(await hrSees('manpower_requirements', ['Approvals']), ['wait'], 'the approval inbox shows what is pending');
  assert.deepEqual(await hrSees('manpower_requirements', [], 'hod'), ['wait'], 'its approver, only while it waits with them');
  assert.deepEqual(await hrSees('manpower_requirements', ['Candidates']), []);
});

test('candidates: one row per application, and those with none', async () => {
  const at = await hrAll('candidates', 'Candidates');
  assert.deepEqual(Object.keys(at).sort(), ['ap1', 'ap2', 'c2']);
  assert.deepEqual([at.ap1.stage, at.ap1.in_progress, at.ap1.stage_since, at.ap1.project, at.ap1.department, at.ap1.candidate_no], ['Interview round 1', true, '2026-12-22', 'Depot Sample', 'Civil', 'CAN-1']);
  assert.equal(at.ap2.in_progress, false);
  assert.equal(at.c2.stage, 'No application yet');
  assert.ok(!/9999999999|private/.test(JSON.stringify(at)), 'no contact details, no reason');
  assert.deepEqual(await hrSees('candidates', ['Pipeline']), ['ap1', 'ap2'], 'the pipeline holds applications only');
  assert.deepEqual(await hrSees('candidates', ['Requirements', 'Interviews']), []);
});

test('interviews: the clock time as typed, for the panel and the register', async () => {
  const at = await hrAll('interviews', 'Interviews');
  assert.deepEqual(Object.keys(at).sort(), ['i1', 'i2']);
  assert.deepEqual([at.i1.date, at.i1.starts, at.i1.ends, at.i1.days_left], ['2026-12-29', '23:00', '23:30', 3]);
  assert.deepEqual(at.i1.interviewers, ['Priya Sample']);
  assert.equal(at.i2.status, 'Cancelled');
  assert.deepEqual(await hrSees('interviews', [], 'panel'), ['i1'], 'their own, as My Interviews lists them');
  assert.deepEqual(await hrSees('interviews', [], 'other'), []);
});

test('offers and joinings: status and dates, never the pay', async () => {
  const offers = await hrAll('job_offers', 'Offers');
  assert.deepEqual(Object.keys(offers).sort(), ['o1', 'o2', 'o3']);
  assert.deepEqual([offers.o1.status, offers.o1.sent_on, offers.o1.days_left, offers.o1.joining_date], ['Sent', '2026-12-20', -1, '2027-01-15']);
  assert.deepEqual(offers.o2.waiting_with, ['Hari Sample']);
  assert.deepEqual(await hrSees('job_offers', [], 'hod'), ['o2'], 'its approver, only while it waits');
  assert.deepEqual(await hrSees('job_offers', ['Joining']), []);
  const joinings = await hrAll('joinings', 'Joining');
  assert.deepEqual(Object.keys(joinings).sort(), ['j1', 'j2']);
  assert.deepEqual([joinings.j1.joining_date, joinings.j1.days_left], ['2026-12-31', 5]);
  assert.deepEqual([joinings.j2.joined_on, joinings.j2.days_left], ['2026-12-02', undefined]);
  assert.deepEqual(await hrSees('joinings', ['Pre-Joining']), ['j1', 'j2']);
  assert.deepEqual(await hrSees('joinings', ['Offers'], 'hod'), []);
  assert.ok(!JSON.stringify([offers, joinings]).includes('700000'));
});

/* ── Tour & Travel ── */

const TT = 'Tour, Travel & Expense';
const TOURS = {
  'users/mgr': { name: 'Mohan Sample' },
  'travelRequests/r1': { ...org, referenceNumber: 'TR-1', employeeUserId: 'goer', employeeName: 'Gita Sample', createdBy: 'pa', currentApprovers: ['mgr'], approvalStages: [{ stageName: 'Manager' }, { stageName: 'Director' }], currentStageIndex: 0, status: 'UNDER_APPROVAL', departureDate: '2027-01-02', returnDate: '2027-01-04', itinerary: [{ fromCity: 'Bhubaneswar', toCity: 'Ranchi' }, { fromCity: 'Ranchi', toCity: 'Patna' }], estimate: { total: 15000 } },
  'travelRequests/r2': { ...org, referenceNumber: 'TR-2', employeeUserId: 'other', status: 'CLOSED', claimId: 'c1' },
  'travelRequests/r3': { ...org, referenceNumber: 'TR-3', employeeUserId: 'goer', status: 'APPROVED', deleted: true },
  'travelRequests/r4': { organizationId: 'other', referenceNumber: 'TR-4', employeeUserId: 'goer', status: 'APPROVED' },
  'travelAdvances/a1': { ...org, referenceNumber: 'AD-1', employeeUserId: 'goer', paidAmount: 10000, settledAmount: 4000, paidOn: '2026-12-16', status: 'PARTIALLY_SETTLED' },
  'travelAdvances/a2': { ...org, referenceNumber: 'AD-2', employeeUserId: 'other', requestedAmount: 500, status: 'REQUESTED' },
  'travelClaims/c1': { ...org, referenceNumber: 'CL-1', employeeUserId: 'goer', employeeName: 'Gita Sample', reportingManagerId: 'mgr', totalClaimed: 9000, netPayable: 9000, status: 'MANAGER_REVIEW' },
  'travelClaims/c2': { ...org, referenceNumber: 'CL-2', employeeUserId: 'other', reportingManagerId: 'mgr', totalApproved: 700, netPayable: 700, status: 'PAYMENT_PENDING' },
  'travelClaims/c3': { ...org, referenceNumber: 'CL-3', employeeUserId: 'other', netPayable: 300, status: 'PAID' },
};
const ttSees = (id, rights, userId = 'u1') => sees(id, TOURS, { [TT]: ['View Module'], ...Object.fromEntries(Object.entries(rights).map(([page, actions]) => [`${TT}.${page}`, actions])) }, { userId });
const ttAll = async (id, page) => values(await seen(source(id), viewer({ [TT]: ['View Module'], [`${TT}.${page}`]: ['View', 'View All'] }), reader(TOURS)));

test('tours: the route, the approval, and who may see them', async () => {
  const at = await ttAll('tour_requests', 'Tour Requests');
  assert.deepEqual(Object.keys(at).sort(), ['r1', 'r2']);
  assert.deepEqual(at.r1.places, ['Bhubaneswar', 'Ranchi', 'Patna']);
  assert.deepEqual([at.r1.status, at.r1.step, at.r1.estimate, at.r1.days_left], ['Under approval', 'Manager', 15000, 7]);
  assert.deepEqual(at.r1.waiting_with, ['Mohan Sample']);
  assert.deepEqual([at.r2.open, at.r2.claim_raised], [false, true]);
  assert.equal(await sees('tour_requests', TOURS, { [`${TT}.Tour Requests`]: ['View', 'View All'] }, { userId: 'goer' }), null);
  for (const userId of ['goer', 'pa', 'mgr']) assert.deepEqual(await ttSees('tour_requests', {}, userId), ['r1'], userId);
  assert.deepEqual(await ttSees('tour_requests', { 'Tour Requests': ['View'] }), [], 'View without View All shows only their own');
});

test('advances: what is unsettled', async () => {
  const at = await ttAll('tour_advances', 'Advances');
  assert.deepEqual([at.a1.unsettled, at.a1.days_held, at.a1.status], [6000, 10, 'Partially settled']);
  assert.deepEqual([at.a2.unsettled, at.a2.days_held], [0, undefined]);
  assert.deepEqual(await ttSees('tour_advances', {}, 'goer'), ['a1']);
  assert.deepEqual(await ttSees('tour_advances', { Claims: ['View', 'View All'] }), []);
});

test('claims: still to pay, and who reviews them', async () => {
  const at = await ttAll('tour_claims', 'Claims');
  assert.equal(at.c1.waiting_with, 'Mohan Sample');
  assert.equal(at.c1.to_pay, undefined, 'not known before approval');
  assert.deepEqual([at.c2.to_pay, at.c2.open], [700, true]);
  assert.deepEqual([at.c3.to_pay, at.c3.open], [0, false]);
  assert.deepEqual(await ttSees('tour_claims', {}, 'goer'), ['c1']);
  assert.deepEqual(await ttSees('tour_claims', {}, 'mgr'), []);
  assert.deepEqual(await ttSees('tour_claims', { Approvals: ['View'] }, 'mgr'), ['c1'], 'the inbox holds what is theirs to review');
  assert.deepEqual(await ttSees('tour_claims', { Claims: ['View'] }, 'mgr'), ['c1', 'c2']);
  assert.deepEqual(await ttSees('tour_claims', { Claims: ['View'] }), []);
  assert.deepEqual(await ttSees('tour_claims', { Claims: ['View', 'Verify'] }), ['c1', 'c2', 'c3']);
});

/* ── Employees ── */

const STAFF = {
  'employees/r1': { employeeId: '1', employeeNo: 'E1', name: 'Anil Sample', designation: '', department: 'Civil', employmentState: 'Relieved', exitDate: '2026-01-31', dateOfJoin: '2020-01-01', phone: '9999999999' },
  'employees/r2': { employeeId: '2', employeeNo: 'E2', name: 'Bina Sample', designation: 'Accountant', location: 'Ranchi', employmentState: 'Active', reportingManagerEmployeeId: '1' },
  'employees/r2-copy': { employeeNo: 'E2', name: 'Bina Sample' },
  'employees/r3': { employeeId: '3', employeeNo: 'E3', name: 'Chand Sample', employmentState: 'Relieved', exitDate: '2026-05-31', dateOfJoin: '2020-01-01', reportingManagerName: 'Anil Sample' },
  'employees/r4': { employeeNo: 'E4', name: 'Added By Hand' },
  'employees/pay': { employeeId: 'E2', name: 'Bina Sample', salaryMonth: '2026-11', netSalary: 1 },
  'greythrCurrentRoster/1': { employeeId: '1', employeeNo: 'E1', name: 'Anil Sample', designation: 'Manager' },
  'greythrCurrentRoster/5': { employeeId: '5', employeeNo: 'E5', name: 'New Sample', designation: 'Trainee', employmentState: 'Active' },
};

test('the directory: one row a person, working or left as the employee register has it', async () => {
  const rows = await seen(source('employee_directory'), viewer({ 'Settings.Employee Management': ['View'] }), reader(STAFF));
  const at = Object.fromEntries(rows.map((row) => [row.values.code, row.values]));
  assert.deepEqual(rows.map((row) => row.values.code).sort(), ['E1', 'E2', 'E3', 'E4', 'E5'], 'copies and pay rows are not people');
  assert.deepEqual([at.E1.standing, at.E1.designation], ['Working', 'Manager'], 'the current roster outranks an old exit');
  assert.equal(at.E2.reporting_manager, 'Anil Sample');
  assert.equal(at.E3.standing, 'Left');
  assert.equal(at.E4.standing, 'Not known');
  assert.equal(at.E5.standing, 'Working');
  assert.equal(rows.find((row) => row.values.code === 'E2').href, '/employee/2');
  assert.deepEqual(Object.keys(at.E1).sort(), ['code', 'department', 'designation', 'name', 'standing']);
});

test('the directory needs the employee register\'s right', async () => {
  assert.equal(await sees('employee_directory', STAFF, {}), null);
  assert.equal(await sees('employee_directory', STAFF, { Employee: ['View Module'], 'Employee.Manage': ['View'], 'Office Hub.Employees': ['View'] }), null);
});
