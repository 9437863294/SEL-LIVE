import assert from 'node:assert/strict';
import test from 'node:test';

const { recentMonths, summariseIndents, summariseRfqs } = await import(
  '../src/lib/project-management-indent-rfq-dashboard.ts'
);
const { normalizeIndent } = await import('../src/lib/project-management-indent-register.ts');
const { readAward, readRfq } = await import('../src/lib/project-management-rfq-register.ts');

const today = '2026-12-23';
const now = Date.parse('2026-12-23T12:00:00');
const reader = { userId: 'me', stageCount: 2, today, now };
const at = (iso) => new Date(iso);

const indent = (id, data = {}) =>
  normalizeIndent(id, {
    indentNumber: id,
    indentDate: '2026-12-10',
    requiredDate: '2027-02-01',
    status: 'Submitted',
    workflowEnrolled: true,
    currentStepIndex: 0,
    assignees: ['someone'],
    totalAmount: 1000,
    items: [{ requestedQty: 1 }, { requestedQty: 2 }],
    ...data,
  });

test('the months run up to this one, over the turn of a year', () => {
  assert.deepEqual(
    recentMonths('2027-02-05').map((month) => month.key),
    ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'],
  );
  assert.equal(recentMonths(today).length, 6);
});

test('indents are counted by status, and only live ones carry value into the month', () => {
  const summary = summariseIndents(
    [
      indent('draft', { status: 'Draft', currentStepIndex: -1 }),
      indent('legacy', { status: 'Draft', workflowEnrolled: false, indentDate: '2026-11-30' }),
      indent('waiting'),
      indent('approved', { status: 'Approved', approvedAt: at('2026-12-02T10:00:00'), indentDate: '2026-11-20' }),
      indent('approved-before', { status: 'Approved', approvedAt: at('2026-11-28T10:00:00') }),
      indent('rejected', { status: 'Rejected' }),
      indent('undated', { status: 'Cancelled', indentDate: '' }),
    ],
    reader,
  );
  assert.deepEqual(summary.byStatus, { Draft: 2, Submitted: 1, Approved: 2, Rejected: 1, Cancelled: 1 });
  assert.deepEqual([summary.total, summary.lineItems, summary.legacyDrafts], [7, 14, 1]);
  assert.deepEqual([summary.approvedValue, summary.inApprovalValue], [2000, 1000]);
  assert.deepEqual([summary.approvedThisMonth, summary.approvedValueThisMonth], [1, 1000]);
  const [november, december] = summary.months.slice(-2);
  assert.deepEqual([november.count, november.value], [2, 2000]);
  // The rejected one was raised in December, but asks for nothing any more.
  assert.deepEqual([december.count, december.value], [4, 3000]);
});

test('what waits is laid out over the stages, and what no stage page lists is counted apart', () => {
  const { approval } = summariseIndents(
    [
      indent('mine', { assignees: ['me'], deadline: at('2026-12-22T10:00:00') }),
      indent('second', { currentStepIndex: 1, deadline: at('2026-12-24T10:00:00') }),
      indent('nobody', { currentStepIndex: 1, assignees: [] }),
      indent('gone', { currentStepIndex: 5 }),
      indent('done', { status: 'Approved', assignees: ['me'] }),
    ],
    reader,
  );
  assert.deepEqual(approval, {
    byStage: [
      { waiting: 1, sentBack: 0 },
      { waiting: 2, sentBack: 0 },
    ],
    stranded: 1,
    unassigned: 1,
    pastDeadline: 1,
    mine: 1,
  });
});

test('needed within a week counts what is not approved yet, today and overdue included', () => {
  const summary = summariseIndents(
    [
      indent('late', { requiredDate: '2026-12-20' }),
      indent('today', { requiredDate: today }),
      indent('day-seven', { requiredDate: '2026-12-30' }),
      indent('day-eight', { requiredDate: '2026-12-31' }),
      indent('no-date', { requiredDate: '' }),
      indent('sent-back', {
        status: 'Draft',
        currentStepIndex: -1,
        requiredDate: '2026-12-24',
        actionLogs: [{ action: 'Submitted' }, { action: 'Needs Correction' }],
      }),
      // From before approvals: counts as approved.
      indent('legacy', { status: 'Draft', workflowEnrolled: false, requiredDate: '2026-12-01' }),
      indent('approved', { status: 'Approved', requiredDate: '2026-12-01' }),
    ],
    reader,
  );
  assert.deepEqual([summary.neededSoon, summary.neededPast, summary.sentBack], [4, 1, 1]);
});

const rfq = (id, data = {}) =>
  readRfq(id, {
    rfqNumber: id,
    rfqDate: '2026-12-10',
    status: 'Sent',
    vendorIds: ['v1', 'v2'],
    items: [{ rfqItemId: 'i1', qty: 1 }],
    ...data,
  });
const award = (id, data = {}) =>
  readAward(id, {
    rfqId: 'a',
    status: 'Pending',
    currentStepIndex: 0,
    assignees: ['me'],
    totalAmount: 500,
    items: [{ rfqItemId: 'i1' }],
    ...data,
  });

test('RFQs count the vendors asked, the quotes late and what was awarded', () => {
  const summary = summariseRfqs(
    [
      rfq('draft', { status: 'Draft' }),
      rfq('late', { dueDate: '2026-12-20' }),
      rfq('due-today', { dueDate: today }),
      rfq('won', {
        status: 'Partially Awarded',
        rfqDate: '2026-10-05',
        items: [
          { rfqItemId: 'i1', awardedVendorId: 'v1', awardedAmount: 750, poId: 'p1' },
          { rfqItemId: 'i2', qty: 1 },
        ],
      }),
    ],
    [],
    reader,
  );
  assert.equal(summary.invitations, 6);
  assert.deepEqual([summary.byStatus.Draft, summary.byStatus.Sent, summary.byStatus['Partially Awarded']], [1, 2, 1]);
  assert.equal(summary.quotesOverdue, 1);
  assert.deepEqual([summary.awardedItems, summary.awardedValue], [1, 750]);
  assert.deepEqual(
    summary.months.map(({ key, count, value }) => [key, count, value]),
    [
      ['2026-07', 0, 0],
      ['2026-08', 0, 0],
      ['2026-09', 0, 0],
      ['2026-10', 1, 750],
      ['2026-11', 0, 0],
      ['2026-12', 3, 0],
    ],
  );
});

test('an RFQ that has ended is neither with its vendors nor late, and one ended as a draft asked nobody', () => {
  const summary = summariseRfqs(
    [
      rfq('cancelled', { status: 'Cancelled', closedFromStatus: 'Sent', dueDate: '2026-12-01' }),
      rfq('never-sent', { status: 'Cancelled', closedFromStatus: 'Draft' }),
      rfq('closed', { status: 'Closed', closedFromStatus: 'Partially Awarded', dueDate: '2026-12-01' }),
    ],
    [],
    reader,
  );
  assert.deepEqual([summary.byStatus.Cancelled, summary.byStatus.Closed, summary.byStatus.Sent], [2, 1, 0]);
  assert.deepEqual([summary.invitations, summary.quotesOverdue], [4, 0]);
});

test('a request sent back waits for nobody and holds no value', () => {
  const summary = summariseRfqs(
    [rfq('a')],
    [
      award('waiting'),
      award('second', { status: 'In Progress', currentStepIndex: 1, assignees: ['other'] }),
      award('sent-back', { status: 'Needs Correction', deadline: at('2026-12-01T10:00:00') }),
      award('no', { status: 'Rejected', currentStepIndex: -1 }),
      award('yes', { status: 'Approved', currentStepIndex: -1, poCreatedAt: at('2026-12-02T10:00:00') }),
    ],
    reader,
  );
  assert.deepEqual(summary.approval.byStage, [
    { waiting: 1, sentBack: 1 },
    { waiting: 1, sentBack: 0 },
  ]);
  assert.deepEqual([summary.approval.mine, summary.approval.pastDeadline], [1, 0]);
  assert.deepEqual([summary.requestsInApproval, summary.inApprovalValue, summary.requestsSentBack], [2, 1000, 1]);
  assert.deepEqual([summary.requestsApproved, summary.approvedValue, summary.requestsRejected], [1, 500, 1]);
});

test('an approved award is without an order only while its items are on none', () => {
  const approved = (id, data = {}) => award(id, { status: 'Approved', currentStepIndex: -1, ...data });
  const { withoutOrder } = summariseRfqs(
    [rfq('a'), rfq('b', { items: [{ rfqItemId: 'i1', poId: 'p1' }] }), rfq('d', { status: 'Closed' })],
    [
      approved('failed'),
      approved('ordered', { poCreatedAt: at('2026-12-02T10:00:00') }),
      approved('ordered-by-hand', { rfqId: 'b' }),
      approved('rfq-deleted', { rfqId: 'c' }),
      approved('given-up', { rfqId: 'd' }),
      award('waiting'),
    ],
    reader,
  );
  assert.deepEqual(
    withoutOrder.map((entry) => entry.id),
    ['failed'],
  );
});
