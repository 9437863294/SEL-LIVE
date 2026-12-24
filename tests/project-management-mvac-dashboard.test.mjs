import assert from 'node:assert/strict';
import test from 'node:test';

const {
  isMvacLive,
  isMvacUnrecorded,
  mvacDate,
  mvacDocTotals,
  mvacGrnSourcesByLine,
  mvacPlace,
  mvacPlaceText,
  mvacRaisedOn,
  mvacStagePosition,
  summariseMvacRegister,
} = await import('../src/lib/project-management-mvac-dashboard.ts');

const { workflowRunPosition, approvedStepNames } = await import(
  '../src/lib/workflow-run-position.ts'
);
const { supplyTotalText } = await import('../src/lib/project-management-supply-register.ts');

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const steps = [
  { id: '1', name: 'Site Verification' },
  { id: '2', name: 'Client Joint Acceptance' },
];

const approve = (stepName, timestamp = '2026-11-10T00:00:00.000Z') => ({
  stepName,
  action: 'Approve',
  timestamp,
});

/** A certificate as raising it stores it: at the first stage, with somebody there. */
const certificate = (id, overrides = {}) => ({
  id,
  docNumber: `MVAC-${id}`,
  docDate: '2026-11-10',
  status: 'Open',
  vendorName: 'Havells',
  workflowStepId: '1',
  workflowStage: 'Site Verification',
  workflowStatus: 'In Progress',
  assignees: ['u1'],
  history: [{ stepName: 'Creation', action: 'Created' }],
  ...overrides,
});
const atSecond = {
  workflowStepId: '2',
  workflowStage: 'Client Joint Acceptance',
  history: [approve('Site Verification')],
};
const throughRun = {
  workflowStepId: null,
  workflowStage: 'Completed',
  workflowStatus: 'Completed',
  assignees: [],
  history: [approve('Site Verification'), approve('Client Joint Acceptance')],
};
const rejected = { workflowStepId: null, workflowStage: 'Rejected', workflowStatus: 'Rejected', assignees: [] };
/** Raised while no workflow was configured: it has none of the run's fields. */
const withoutRun = {
  workflowStepId: undefined,
  workflowStage: undefined,
  workflowStatus: undefined,
  assignees: undefined,
  history: undefined,
};

const line = (docId, overrides = {}) => ({
  docId,
  poId: 'po1',
  poLineId: 'l1',
  unit: 'Nos',
  presentedQty: 10,
  acceptedQty: 10,
  status: 'Accepted',
  ...overrides,
});

const NOW = new Date('2026-11-20T00:00:00.000Z');
const summarise = (docs, items = [], rest = {}) => summariseMvacRegister({ docs, items, steps, now: NOW, ...rest });

/* ── Dates ──────────────────────────────────────────────────────────────────────────────────── */

test('mvacDate reads every shape the register holds', () => {
  assert.equal(mvacDate('2026-11-10')?.getUTCFullYear(), 2026);
  assert.equal(mvacDate({ seconds: 1763337600 })?.getTime(), 1763337600 * 1000);
  assert.equal(mvacDate(new Date('2026-01-02T00:00:00Z'))?.getUTCMonth(), 0);
  assert.equal(mvacDate(''), null);
  assert.equal(mvacDate('not a date'), null);
});

test('a certificate is raised on its document date, falling back to when it was created', () => {
  assert.equal(mvacRaisedOn({ id: 'a', docDate: '2026-11-10' })?.getUTCDate(), 10);
  assert.equal(
    mvacRaisedOn({ id: 'a', createdAt: { seconds: 1762992000 } })?.getTime(),
    1762992000 * 1000,
  );
  assert.equal(mvacRaisedOn({ id: 'a' }), null);
});

/* ── What holds quantity ────────────────────────────────────────────────────────────────────── */

test('drafts and cancellations hold no quantity', () => {
  assert.equal(isMvacLive(certificate('1')), true);
  assert.equal(isMvacLive(certificate('1', { status: 'Completed' })), true);
  assert.equal(isMvacLive(certificate('1', { status: 'Draft' })), false);
  assert.equal(isMvacLive(certificate('1', { status: 'Cancelled' })), false);
});

test('the quantity is kept by unit, and one still to be decided is not a refused one', () => {
  const totals = mvacDocTotals([
    line('d1', { presentedQty: 6, acceptedQty: 4 }),
    line('d1'),
    line('d1', { unit: 'Mtr', presentedQty: 250, acceptedQty: undefined, status: 'Pending' }),
  ]);
  assert.equal(supplyTotalText(totals, 'presentedQty'), '16 Nos + 250 Mtr');
  assert.equal(supplyTotalText(totals, 'acceptedQty'), '14 Nos');
  assert.equal(supplyTotalText(totals, 'notAcceptedQty'), '2 Nos');
  // Accepting more than was submitted is a data error, not a negative refusal.
  assert.equal(supplyTotalText(mvacDocTotals([line('d1', { presentedQty: 2, acceptedQty: 5 })]), 'notAcceptedQty'), '—');
  assert.deepEqual(mvacDocTotals(), []);
});

/* ── Where a certificate stands ─────────────────────────────────────────────────────────────── */

test('a certificate stands at the stage it was sent to, which is where its page lists it', () => {
  assert.deepEqual(mvacPlace(certificate('1'), steps), { kind: 'stage', index: 0 });
  assert.deepEqual(mvacPlace(certificate('1', atSecond), steps), { kind: 'stage', index: 1 });
  // Step ids have been stored as numbers too.
  assert.deepEqual(mvacPlace(certificate('1', { workflowStepId: 2 }), steps), { kind: 'stage', index: 1 });
  assert.deepEqual(mvacPlace(certificate('1', throughRun), steps), { kind: 'through' });
  assert.deepEqual(mvacPlace(certificate('1', rejected), steps), { kind: 'rejected' });
  assert.deepEqual(mvacPlace(certificate('1', withoutRun), steps), { kind: 'register' });
  assert.deepEqual(mvacPlace(certificate('1', { workflowStepId: '9', workflowStage: 'Store check' }), steps), {
    kind: 'stranded',
    stage: 'Store check',
  });
  // What the register says comes first: a cancelled certificate is on nobody's page.
  assert.deepEqual(mvacPlace(certificate('1', { status: 'Cancelled' }), steps), { kind: 'cancelled' });
  assert.deepEqual(mvacPlace(certificate('1', { status: 'Draft', ...withoutRun }), steps), { kind: 'draft' });
});

test('where it stands is put in words', () => {
  const words = (overrides) => mvacPlaceText(mvacPlace(certificate('1', overrides), steps), steps);
  assert.equal(words(atSecond), 'Client Joint Acceptance');
  assert.equal(words(throughRun), 'Through every stage');
  assert.equal(words(rejected), 'Rejected');
  assert.equal(words({ workflowStepId: '9', workflowStage: 'Store check' }), 'Store check, no longer a stage');
  assert.equal(words({ status: 'Cancelled' }), '—');
});

test('what it has passed is read from its history, up to the first gap', () => {
  assert.equal(mvacStagePosition(certificate('1'), steps), 0);
  assert.equal(mvacStagePosition(certificate('1', atSecond), steps), 1);
  assert.equal(mvacStagePosition(certificate('1', throughRun), steps), 2);
  const skipped = certificate('1', { history: [approve('Client Joint Acceptance')] });
  assert.equal(mvacStagePosition(skipped, steps), 0);
});

test('the position rule is the shared one, not a second copy', () => {
  const history = [approve('Site Verification')];
  assert.equal(mvacStagePosition(certificate('1', { history }), steps), workflowRunPosition(history, steps));
  assert.deepEqual([...approvedStepNames(history)], ['Site Verification']);
});

/* ── Where material came from ───────────────────────────────────────────────────────────────── */

const grnDocs = [
  { id: 'g1', docNumber: 'GRN-0001', docDate: '2026-10-01', decidedDate: '2026-10-02' },
  { id: 'g2', docNumber: 'GRN-0002', docDate: '2026-11-01', decidedDate: '2026-11-03' },
  { id: 'g3', docNumber: 'GRN-0003', docDate: '2026-11-05', status: 'Cancelled' },
];

test('each purchase-order line lists the GRNs that delivered it, newest first', () => {
  const sources = mvacGrnSourcesByLine(
    [
      { docId: 'g1', poId: 'po1', poLineId: 'l1', acceptedQty: 4 },
      { docId: 'g2', poId: 'po1', poLineId: 'l1', acceptedQty: 6 },
      { docId: 'g2', poId: 'po2', poLineId: 'l9', acceptedQty: 2 },
    ],
    grnDocs,
  );
  assert.deepEqual(sources.get('po1::l1'), [
    { grnNumber: 'GRN-0002', date: '2026-11-03', qty: 6 },
    { grnNumber: 'GRN-0001', date: '2026-10-02', qty: 4 },
  ]);
  assert.equal(sources.get('po2::l9')?.length, 1);
});

test('a cancelled GRN never appears behind a line, and nor does a nil receipt', () => {
  const sources = mvacGrnSourcesByLine(
    [
      { docId: 'g3', poId: 'po1', poLineId: 'l1', acceptedQty: 5 },
      { docId: 'g1', poId: 'po1', poLineId: 'l1', acceptedQty: 0 },
    ],
    grnDocs,
  );
  assert.equal(sources.has('po1::l1'), false);
});

/* ── What the register comes to ─────────────────────────────────────────────────────────────── */

test('the reading counts certificates by where they stand, and quantity by unit', () => {
  const reading = summarise(
    [
      certificate('a'),
      certificate('b', atSecond),
      certificate('c', { ...throughRun, status: 'Completed', vendorName: 'Polycab' }),
      certificate('d', { ...withoutRun, status: 'Draft' }),
      certificate('e', { status: 'Cancelled' }),
    ],
    [
      line('a', { acceptedQty: undefined, status: 'Pending' }),
      line('b', { presentedQty: 20, acceptedQty: 15 }),
      line('b', { unit: 'Mtr', presentedQty: 300, acceptedQty: 300, poId: 'po2' }),
      line('c', { presentedQty: 5, acceptedQty: 5 }),
      line('d', { presentedQty: 99, acceptedQty: 0 }),
    ],
  );

  assert.equal(reading.count, 3);
  assert.equal(reading.drafts, 1);
  assert.equal(reading.cancelled, 1);
  assert.equal(reading.inWorkflow, 2);
  assert.equal(reading.completed, 1);
  assert.equal(reading.lines, 4, 'the draft holds no quantity, so its line is not counted');
  assert.equal(reading.orders, 2);
  assert.equal(supplyTotalText(reading.totals, 'presentedQty'), '35 Nos + 300 Mtr');
  assert.equal(supplyTotalText(reading.totals, 'acceptedQty'), '20 Nos + 300 Mtr');
  assert.equal(supplyTotalText(reading.totals, 'notAcceptedQty'), '5 Nos', 'ten still to be decided are not refused');

  assert.deepEqual(
    reading.stages.map((stage) => [
      stage.name,
      stage.waiting,
      stage.cleared,
      supplyTotalText(stage.waitingTotals, 'presentedQty'),
    ]),
    [
      ['Site Verification', 1, 2, '10 Nos'],
      ['Client Joint Acceptance', 1, 1, '20 Nos + 300 Mtr'],
    ],
  );
});

test('a rejected certificate waits at no stage, and neither does one never sent through any', () => {
  const reading = summarise([
    certificate('a', rejected),
    certificate('b', withoutRun),
    certificate('c', { ...withoutRun, status: 'Completed' }),
    certificate('d', { workflowStepId: '9', workflowStage: 'Store check' }),
  ]);
  assert.deepEqual(reading.stages.map((stage) => stage.waiting), [0, 0]);
  assert.equal(reading.inWorkflow, 0);
  assert.equal(reading.rejected, 1);
  assert.equal(reading.stranded, 1);
  assert.equal(reading.completed, 1);
  assert.equal(reading.unrecorded, 1);
});

test('through every stage with nothing recorded is said, because it can never be billed', () => {
  assert.equal(isMvacUnrecorded(certificate('a', throughRun)), true);
  assert.equal(isMvacUnrecorded(certificate('a', { status: 'Partially Completed' })), true);
  assert.equal(isMvacUnrecorded(certificate('a', { status: 'Completed' })), false);
  const reading = summarise([certificate('a', throughRun), certificate('b', { ...throughRun, status: 'Completed' })]);
  assert.equal(reading.completed, 2);
  assert.equal(reading.unrecorded, 1);
  // Still in its run, it is not late: the stage is where it is recorded.
  assert.equal(summarise([certificate('a')]).unrecorded, 0);
});

test('past its time, and with nobody to act on it, are counted at a stage only', () => {
  const past = { deadline: { seconds: Date.parse('2026-11-19T00:00:00Z') / 1000 } };
  const later = { deadline: { seconds: Date.parse('2026-11-21T00:00:00Z') / 1000 } };
  const reading = summarise([
    certificate('a', past),
    certificate('b', later),
    certificate('c', { assignees: [] }),
    certificate('d', { ...rejected, ...past }),
  ]);
  assert.equal(reading.overdue, 1);
  assert.equal(reading.unowned, 1);
});

test('with no workflow configured, a signed certificate still reads as finished', () => {
  const reading = summarise(
    [certificate('a', { ...withoutRun, status: 'Completed' }), certificate('b', withoutRun)],
    [],
    { steps: [] },
  );
  assert.equal(reading.completed, 1);
  assert.equal(reading.unrecorded, 1);
  assert.deepEqual(reading.stages, []);
});

test('the oldest waiting certificate is reported in days, and only while it is waiting', () => {
  const settled = certificate('c', { ...throughRun, docDate: '2026-01-01', status: 'Completed' });
  const refused = certificate('d', { ...rejected, docDate: '2026-02-01' });
  const reading = summarise([
    certificate('a', { docDate: '2026-11-01' }),
    certificate('b', { docDate: '2026-11-18' }),
    settled,
    refused,
  ]);
  assert.equal(reading.oldestWaitingDays, 19);
  assert.equal(summarise([settled, refused]).oldestWaitingDays, null);
  // Never sent through a stage, and nothing recorded on it yet: it still waits, on the register.
  assert.equal(summarise([certificate('e', { ...withoutRun, docDate: '2026-11-15' })]).oldestWaitingDays, 5);
});

test('the month series keeps empty months as gaps, and plots what was accepted when it was', () => {
  const reading = summarise(
    [
      certificate('a', { docDate: '2026-10-28', decidedDate: '2026-11-10' }),
      certificate('b', { docDate: '2026-09-02' }),
    ],
    [
      line('a', { acceptedQty: 7 }),
      line('a', { acceptedQty: 0, status: 'Rejected' }),
      line('b', { acceptedQty: undefined, status: 'Pending' }),
    ],
    { months: 4 },
  );
  assert.deepEqual(
    reading.months.map((month) => [month.key, month.raised, month.acceptedLines, month.acceptedQty]),
    [
      ['2026-08', 0, 0, 0],
      ['2026-09', 1, 0, 0],
      ['2026-10', 1, 0, 0],
      ['2026-11', 0, 1, 7],
    ],
  );
});

test('a certificate raised outside the window is counted but not plotted', () => {
  const reading = summarise([certificate('old', { docDate: '2024-01-01' })], [line('old')], { months: 3 });
  assert.equal(reading.count, 1);
  assert.equal(
    reading.months.reduce((sum, month) => sum + month.raised + month.acceptedLines, 0),
    0,
  );
});
