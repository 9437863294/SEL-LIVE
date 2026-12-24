import assert from 'node:assert/strict';
import test from 'node:test';

const {
  analyseJmcRegister,
  formatJmcAmount,
  shortJmcAmount,
  jmcApprovedSteps,
  jmcDate,
  jmcPlace,
  jmcRaisedOn,
  jmcQuantityCheck,
  jmcStageIndex,
  jmcTotals,
  summariseJmcRegister,
} = await import('../src/lib/project-management-jmc-dashboard.ts');

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const steps = [
  { id: '1', name: 'Verification of JMC' },
  { id: '2', name: 'Submission of JMC' },
  { id: '3', name: 'Certified JMC' },
];

const approve = (stepName, timestamp) => ({ stepName, action: 'Approve', timestamp });

const entry = (id, overrides = {}) => ({
  id,
  jmcDate: '2026-11-10T00:00:00.000Z',
  items: [{ rate: 100, certifiedQty: 2, executedQty: 3 }],
  history: [],
  ...overrides,
});

const NOW = new Date('2026-11-19T00:00:00.000Z');

/* ── Dates ──────────────────────────────────────────────────────────────────────────────────── */

test('jmcDate reads the three shapes the register holds', () => {
  assert.equal(jmcDate('2026-11-10T00:00:00.000Z')?.getUTCFullYear(), 2026);
  assert.equal(jmcDate({ seconds: 1763337600 })?.getTime(), 1763337600 * 1000);
  const date = new Date('2026-01-02T00:00:00.000Z');
  assert.equal(jmcDate(date)?.getTime(), date.getTime());
});

test('jmcDate rejects what it cannot read rather than inventing a date', () => {
  assert.equal(jmcDate(null), null);
  assert.equal(jmcDate(''), null);
  assert.equal(jmcDate('not a date'), null);
  assert.equal(jmcDate({}), null);
});

test('a certificate is raised on its JMC date, falling back to when it was created', () => {
  assert.equal(
    jmcRaisedOn({ id: 'a', jmcDate: '2026-11-10T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' })?.getUTCMonth(),
    10,
  );
  assert.equal(jmcRaisedOn({ id: 'b', createdAt: '2026-01-01T00:00:00.000Z' })?.getUTCMonth(), 0);
  assert.equal(jmcRaisedOn({ id: 'c' }), null);
});

/* ── Value ──────────────────────────────────────────────────────────────────────────────────── */

test('a line with a stored total is worth that total, not a recomputed one', () => {
  // 7 × 100 would be 700; the stored figure is what the certificate itself shows.
  const { total } = jmcTotals([{ rate: 100, certifiedQty: 7, totalAmount: 650 }]);
  assert.equal(total, 650);
});

test('a line without a stored total falls back to certified quantity, then executed', () => {
  assert.equal(jmcTotals([{ rate: 100, certifiedQty: 2, executedQty: 9 }]).total, 200);
  assert.equal(jmcTotals([{ rate: 100, executedQty: 9 }]).total, 900);
});

test('certified value never falls back to the executed quantity', () => {
  // Executed but uncertified work is worth nothing yet — that is the whole point of certification.
  assert.equal(jmcTotals([{ rate: 100, executedQty: 9 }]).certified, 0);
  assert.equal(jmcTotals([{ rate: 100, certifiedQty: 2, executedQty: 9 }]).certified, 200);
});

test('certified value ignores a stored total, which covers the whole line', () => {
  assert.equal(jmcTotals([{ rate: 100, certifiedQty: 2, totalAmount: 650 }]).certified, 200);
});

test('unreadable numbers count as zero rather than poisoning the total with NaN', () => {
  const { total, certified } = jmcTotals([{ rate: 'abc', certifiedQty: undefined }, { rate: 50, certifiedQty: 2 }]);
  assert.equal(total, 100);
  assert.equal(certified, 100);
});

test('no items is zero, not an error', () => {
  assert.deepEqual(jmcTotals(), { total: 0, certified: 0 });
  assert.deepEqual(jmcTotals([]), { total: 0, certified: 0 });
});

/* ── Stage ──────────────────────────────────────────────────────────────────────────────────── */

test('only approving actions complete a step', () => {
  const approved = jmcApprovedSteps([
    approve('Verification of JMC', '2026-11-11'),
    { stepName: 'Submission of JMC', action: 'Reject', timestamp: '2026-11-12' },
    { stepName: 'Submission of JMC', action: 'Comment', timestamp: '2026-11-12' },
  ]);
  assert.deepEqual([...approved], ['Verification of JMC']);
});

test('a fresh certificate sits at the first step', () => {
  assert.equal(jmcStageIndex(entry('a'), steps), 0);
});

test('a certificate sits at the first step it has not cleared', () => {
  assert.equal(jmcStageIndex(entry('a', { history: [approve('Verification of JMC', '2026-11-11')] }), steps), 1);
});

test('clearing every step puts a certificate past the end of the run', () => {
  const history = steps.map((step) => approve(step.name, '2026-11-12'));
  assert.equal(jmcStageIndex(entry('a', { history }), steps), steps.length);
});

test('a skipped step is reported as the gap, not papered over by a later approval', () => {
  // The workflow can be reconfigured under certificates already in flight. Counting approvals
  // would call this one "two steps done"; it is actually still waiting on the first.
  const history = [approve('Submission of JMC', '2026-11-12'), approve('Certified JMC', '2026-11-13')];
  assert.equal(jmcStageIndex(entry('a', { history }), steps), 0);
});

test('with no workflow configured nothing is complete', () => {
  const reading = summariseJmcRegister({ entries: [entry('a')], steps: [], now: NOW });
  assert.equal(reading.completed, 0);
  assert.equal(reading.inProgress, 1);
  assert.deepEqual(reading.stages, []);
});

/* ── Where a certificate stands ─────────────────────────────────────────────────────────────── */

test('a certificate stands at the step it was sent to, which is what the stage page lists by', () => {
  // Its history says the first step was passed; it has since been sent back to it.
  const sentBack = entry('a', { currentStepId: '1', history: [approve('Verification of JMC', '2026-11-11')] });
  assert.deepEqual(jmcPlace(sentBack, steps), { kind: 'stage', index: 0 });
  assert.deepEqual(jmcPlace(entry('b', { currentStepId: 3 }), steps), { kind: 'stage', index: 2 });
});

test('a certificate with no step on it is placed by its history', () => {
  assert.deepEqual(jmcPlace(entry('a'), steps), { kind: 'stage', index: 0 });
  assert.deepEqual(
    jmcPlace(entry('b', { history: steps.map((step) => approve(step.name, '2026-11-12')) }), steps),
    { kind: 'through' },
  );
});

test('how it ended comes before any step still written on it', () => {
  assert.deepEqual(jmcPlace(entry('a', { status: 'Rejected', currentStepId: '1' }), steps), { kind: 'rejected' });
  assert.deepEqual(jmcPlace(entry('b', { status: 'Cancelled' }), steps), { kind: 'rejected' });
  assert.deepEqual(jmcPlace(entry('c', { status: 'Completed', currentStepId: '1' }), steps), { kind: 'through' });
});

test('a certificate at a step since removed is on no stage, and with no workflow there is nowhere to be', () => {
  assert.deepEqual(jmcPlace(entry('a', { currentStepId: '9', stage: 'Old check' }), steps), {
    kind: 'removed',
    stage: 'Old check',
  });
  assert.deepEqual(jmcPlace(entry('b', { currentStepId: '9' }), []), { kind: 'none' });
  assert.deepEqual(jmcPlace(entry('c'), []), { kind: 'none' });
});

/* ── The reading ────────────────────────────────────────────────────────────────────────────── */

test('every certificate is counted once, as waiting at exactly one step', () => {
  const entries = [
    entry('a'),
    entry('b', { history: [approve('Verification of JMC', '2026-11-11')] }),
    entry('c', { history: steps.map((step) => approve(step.name, '2026-11-12')) }),
  ];
  const reading = summariseJmcRegister({ entries, steps, now: NOW });

  assert.equal(reading.count, 3);
  assert.equal(reading.completed, 1);
  assert.equal(reading.inProgress, 2);
  assert.equal(
    reading.stages.reduce((sum, stage) => sum + stage.waiting, 0),
    reading.inProgress,
  );
  assert.deepEqual(
    reading.stages.map((stage) => stage.waiting),
    [1, 1, 0],
  );
});

test('a step counts everything that has passed through it, finished or not', () => {
  const entries = [
    entry('a'),
    entry('b', { history: [approve('Verification of JMC', '2026-11-11')] }),
    entry('c', { history: steps.map((step) => approve(step.name, '2026-11-12')) }),
  ];
  const { stages } = summariseJmcRegister({ entries, steps, now: NOW });
  assert.deepEqual(
    stages.map((stage) => stage.cleared),
    [2, 1, 1],
  );
});

test('value and certified value add up across the register', () => {
  const entries = [
    entry('a', { items: [{ rate: 100, certifiedQty: 2, executedQty: 3 }] }),
    entry('b', { items: [{ rate: 50, executedQty: 4 }] }),
  ];
  const reading = summariseJmcRegister({ entries, steps, now: NOW });
  assert.equal(reading.totalValue, 200 + 200);
  assert.equal(reading.certifiedValue, 200);
});

test('a certified quantity of zero is a figure, not a missing one', () => {
  // `certifiedQty ?? executedQty` means an explicit 0 stands: a line measured but certified at
  // nothing is worth nothing, and does NOT quietly fall back to the executed quantity. This is
  // the JMC log's own rule, kept deliberately so the two screens never disagree on a total.
  assert.equal(jmcTotals([{ rate: 50, certifiedQty: 0, executedQty: 4 }]).total, 0);
  assert.equal(jmcTotals([{ rate: 50, executedQty: 4 }]).total, 200);
});

test('the month series always spans the asked-for window, gaps included', () => {
  const reading = summariseJmcRegister({ entries: [entry('a')], steps, now: NOW, months: 6 });
  assert.equal(reading.months.length, 6);
  assert.equal(reading.months[reading.months.length - 1].key, '2026-11');
  assert.equal(reading.months[reading.months.length - 1].label, 'Nov 26');
  assert.equal(reading.months[0].key, '2026-06');
  assert.equal(reading.months[reading.months.length - 1].raised, 1);
  assert.equal(reading.months[0].raised, 0);
});

test('a certificate older than the window is still valued, just not plotted', () => {
  const old = entry('old', { jmcDate: '2024-01-05T00:00:00.000Z' });
  const reading = summariseJmcRegister({ entries: [old], steps, now: NOW });
  assert.equal(reading.count, 1);
  assert.equal(reading.certifiedValue, 200);
  assert.equal(
    reading.months.reduce((sum, month) => sum + month.raised, 0),
    0,
  );
});

test('the oldest wait counts only unfinished certificates', () => {
  const entries = [
    entry('done', { jmcDate: '2024-01-05T00:00:00.000Z', history: steps.map((s) => approve(s.name, '2024-02-01')) }),
    entry('open', { jmcDate: '2026-11-09T00:00:00.000Z' }),
  ];
  assert.equal(summariseJmcRegister({ entries, steps, now: NOW }).oldestWaitingDays, 10);
});

test('a rejected certificate is counted as raised, and is out of every other figure', () => {
  const reading = summariseJmcRegister({
    entries: [
      entry('open', { currentStepId: '2' }),
      entry('rejected', { status: 'Rejected', jmcDate: '2026-10-01T00:00:00.000Z' }),
    ],
    steps,
    now: NOW,
  });
  assert.equal(reading.count, 2);
  assert.equal(reading.rejected, 1);
  assert.equal(reading.inProgress, 1);
  assert.equal(reading.totalValue, 200);
  assert.equal(reading.oldestWaitingDays, 9);
  assert.deepEqual(reading.stages.map((stage) => stage.waiting), [0, 1, 0]);
  assert.equal(reading.months.reduce((sum, month) => sum + month.raised, 0), 2);
  assert.equal(reading.months.reduce((sum, month) => sum + month.certifiedValue, 0), 200);
});

/* ── The quantity guard ─────────────────────────────────────────────────────────────────────── */

test('an executed quantity within the uncertified balance is fine', () => {
  const check = jmcQuantityCheck({ executedQty: 30, boqQty: 100, totalCertifiedQty: 60 });
  assert.deepEqual(check, { balance: 40, excess: 0, over: false, unchecked: false });
});

test('the balance is what previous certificates left, not the whole BOQ quantity', () => {
  const check = jmcQuantityCheck({ executedQty: 50, boqQty: 100, totalCertifiedQty: 60 });
  assert.equal(check.balance, 40);
  assert.equal(check.excess, 10);
  assert.equal(check.over, true);
});

test('exactly exhausting the balance is within it, not over', () => {
  assert.equal(jmcQuantityCheck({ executedQty: 40, boqQty: 100, totalCertifiedQty: 60 }).over, false);
});

test('a fully certified line has no balance left', () => {
  const check = jmcQuantityCheck({ executedQty: 1, boqQty: 100, totalCertifiedQty: 100 });
  assert.equal(check.balance, 0);
  assert.equal(check.over, true);
});

test('decimals that do not add up exactly in a computer do not refuse the last of a line', () => {
  const check = jmcQuantityCheck({ executedQty: 0.1, boqQty: 0.3, totalCertifiedQty: 0.2 });
  assert.equal(check.over, false);
  assert.equal(check.excess, 0);
  assert.equal(jmcQuantityCheck({ executedQty: 0, boqQty: 0.3, totalCertifiedQty: 0.1 + 0.2 }).balance, 0);
  assert.equal(jmcQuantityCheck({ executedQty: 0.101, boqQty: 0.3, totalCertifiedQty: 0.2 }).over, true);
});

test('certification beyond the BOQ quantity does not produce a negative balance', () => {
  // The register can already hold more certified than the line carries — a variation, or an
  // over-measurement from before this check existed. The balance floors at zero rather than
  // going negative and quietly licensing more.
  const check = jmcQuantityCheck({ executedQty: 0, boqQty: 100, totalCertifiedQty: 130 });
  assert.equal(check.balance, 0);
  assert.equal(check.over, false);
});

test('a line with no BOQ quantity is unchecked, not over and not within', () => {
  for (const boqQty of [0, null, undefined, '']) {
    const check = jmcQuantityCheck({ executedQty: 999, boqQty, totalCertifiedQty: 0 });
    assert.equal(check.unchecked, true, `boqQty ${String(boqQty)}`);
    assert.equal(check.over, false, `boqQty ${String(boqQty)}`);
  }
});

test('quantities arriving as strings are read as numbers', () => {
  const check = jmcQuantityCheck({ executedQty: '50', boqQty: '100', totalCertifiedQty: '60' });
  assert.equal(check.over, true);
  assert.equal(check.excess, 10);
});

test('amounts read in lakh and crore, and a bad number does not print NaN', () => {
  assert.equal(formatJmcAmount(48000), '₹48,000');
  assert.equal(formatJmcAmount(18_40_000), '₹18.40 L');
  assert.equal(formatJmcAmount(3_20_00_000), '₹3.20 Cr');
  assert.equal(formatJmcAmount(-1_00_000), '-₹1.00 L');
  assert.equal(formatJmcAmount(Number.NaN), '₹0');
  assert.deepEqual(
    [2_40_00_000, 60_00_000, 1_62_00_000, 10_00_000, 1_00_00_000, 48_000, 0].map(shortJmcAmount),
    ['₹2.4 Cr', '₹60 L', '₹1.62 Cr', '₹10 L', '₹1 Cr', '₹48,000', '₹0'],
  );
});

test('an empty register reads as empty, not as an error', () => {
  const reading = summariseJmcRegister({ entries: [], steps, now: NOW });
  assert.equal(reading.count, 0);
  assert.equal(reading.totalValue, 0);
  assert.equal(reading.oldestWaitingDays, null);
  assert.deepEqual(
    reading.stages.map((stage) => stage.waiting),
    [0, 0, 0],
  );
});

/* ── Analytics ──────────────────────────────────────────────────────────────────────────────── */

const day = (iso) => `${iso}T00:00:00.000Z`;

test('rejected certificates leave every figure but their own count and value', () => {
  const analytics = analyseJmcRegister({
    entries: [
      entry('a'),
      entry('r', { status: 'Rejected', items: [{ rate: 100, executedQty: 5 }] }),
      entry('r2', { status: ' rejected ', items: [{ rate: 10, executedQty: 1 }] }),
    ],
    steps,
    now: NOW,
  });
  assert.equal(analytics.liveCount, 1);
  assert.equal(analytics.rejectedCount, 2);
  assert.equal(analytics.rejectedValue, 510);
  assert.equal(analytics.measuredValue, 200);
  assert.equal(analytics.openCount, 1);
  assert.equal(
    analytics.pipeline.reduce((sum, bar) => sum + bar.count, 0),
    1,
    'a rejected certificate is not waiting anywhere',
  );
});

test('a certificate at a removed step gets a bar of its own, and one nobody has is counted', () => {
  const analytics = analyseJmcRegister({
    entries: [
      entry('a', { currentStepId: '1', assignees: ['u1'] }),
      entry('b', { currentStepId: '1', assignees: [] }),
      entry('c', { currentStepId: '9', stage: 'Old check' }),
    ],
    steps,
    now: NOW,
  });
  assert.equal(analytics.unownedCount, 1);
  assert.equal(analytics.removedCount, 1);
  assert.equal(analytics.openCount, 3);
  assert.deepEqual(
    analytics.pipeline.map((bar) => [bar.key, bar.count]),
    [['1', 2], ['2', 0], ['3', 0], ['removed', 1], ['done', 0]],
  );
});

test('the pipeline puts each live certificate at its step or through every stage, with its value', () => {
  const analytics = analyseJmcRegister({
    entries: [
      entry('a', { items: [{ rate: 100, executedQty: 1 }] }),
      entry('b', { items: [{ rate: 100, executedQty: 2 }] }),
      entry('c', {
        items: [{ rate: 100, executedQty: 3 }],
        history: [approve('Verification of JMC', day('2026-11-11'))],
      }),
      entry('d', {
        items: [{ rate: 100, executedQty: 4, certifiedQty: 4 }],
        history: steps.map((step) => approve(step.name, day('2026-11-12'))),
      }),
    ],
    steps,
    now: NOW,
  });
  assert.deepEqual(
    analytics.pipeline.map((bar) => [bar.key, bar.kind, bar.count, bar.value]),
    [
      ['1', 'waiting', 2, 300],
      ['2', 'waiting', 1, 300],
      ['3', 'waiting', 0, 0],
      ['done', 'done', 1, 400],
    ],
  );
  assert.equal(analytics.pipeline[3].label, 'Completed');
  assert.equal(analytics.completedCount, 1);
  assert.equal(analytics.completedValue, 400);
  assert.equal(analytics.openCount, 3);
  assert.equal(analytics.openValue, 600);
  assert.equal(analytics.measuredValue, 1000);
  assert.equal(analytics.certifiedValue, 400);
  assert.equal(analytics.certifiedPct, 40);
});

test('scopes group by Scope 1 when every line carries the same Scope 2', () => {
  const analytics = analyseJmcRegister({
    entries: [
      entry('a', {
        items: [
          { scope1: 'Switchyard', scope2: 'Civil', rate: 100, executedQty: 5 },
          { 'Scope 1': 'Control room', 'Scope 2': 'civil', rate: 100, executedQty: 2 },
        ],
      }),
      entry('b', {
        items: [{ scope1: 'switchyard', 'Scope.2': 'CIVIL', rate: 100, executedQty: 1, certifiedQty: 1 }],
      }),
      entry('c', { items: [{ rate: 100, executedQty: 1 }, null] }),
    ],
    steps,
    now: NOW,
  });
  assert.equal(analytics.scopeField, 'Scope 1', '"Civil" in three spellings is still one Scope 2');
  assert.deepEqual(
    analytics.byScope.map((bar) => [bar.label, bar.measured, bar.certified, bar.count]),
    [
      ['Switchyard', 600, 100, 2],
      ['Control room', 200, 0, 1],
      ['No scope', 100, 0, 1],
    ],
  );
});

test('scopes group by Scope 2 once the register spans two, and the smallest fold into Other', () => {
  const names = ['Civil', 'Erection', 'Supply', 'Testing', 'Design', 'Survey', 'ROW', 'Stringing', 'OPGW', 'Misc'];
  const entries = names.map((name, index) =>
    entry(`e${index}`, { items: [{ scope2: name, rate: 1, executedQty: 1000 - index * 100 }] }),
  );
  entries.push(
    entry('both', {
      items: [
        { scope2: 'OPGW', rate: 1, executedQty: 1 },
        { scope2: 'Misc', rate: 1, executedQty: 1 },
      ],
    }),
  );
  const analytics = analyseJmcRegister({ entries, steps, now: NOW });
  assert.equal(analytics.scopeField, 'Scope 2');
  assert.equal(analytics.byScope.length, 9, 'eight scopes and Other');
  assert.deepEqual(
    analytics.byScope.slice(0, 3).map((bar) => bar.label),
    ['Civil', 'Erection', 'Supply'],
  );
  const other = analytics.byScope[8];
  assert.equal(other.key, 'other');
  assert.equal(other.label, 'Other');
  assert.equal(other.measured, 201 + 101);
  assert.equal(other.count, 3, 'a certificate touching two folded scopes counts once');
});

test('open certificates age into buckets, and a passed deadline counts as overdue', () => {
  const open = (id, jmcDate, deadline) => entry(id, { jmcDate, ...(deadline === undefined ? {} : { deadline }) });
  const analytics = analyseJmcRegister({
    entries: [
      open('a', day('2026-11-18'), day('2026-11-18')),
      open('b', day('2026-11-04'), day('2026-11-25')),
      open('c', day('2026-10-20'), { seconds: Date.parse(day('2026-11-01')) / 1000 }),
      open('d', day('2026-09-20')),
      open('e', day('2026-08-21')),
      open('f', day('2026-01-01')),
      open('g', day('2026-12-01')),
      open('h', undefined),
      entry('done', {
        jmcDate: day('2025-01-01'),
        deadline: day('2025-02-01'),
        history: steps.map((step) => approve(step.name, day('2025-03-01'))),
      }),
    ],
    steps,
    now: NOW,
  });
  assert.deepEqual(
    analytics.ageing.map((bucket) => [bucket.key, bucket.count]),
    [
      ['0-7', 2],
      ['8-15', 1],
      ['16-30', 1],
      ['31-60', 1],
      ['61-90', 1],
      ['90+', 1],
    ],
    'a future JMC date counts as raised today; an undated certificate is left out',
  );
  assert.equal(analytics.ageing[0].value, 400);
  assert.equal(analytics.ageing[5].label, 'Over 90 days');
  assert.equal(analytics.openCount, 8);
  assert.equal(analytics.overdueCount, 2, 'the finished certificate\'s old deadline does not count');
  assert.equal(analytics.oldestOpenDays, 322);
});

test('stage times average the days from reaching a step to clearing it', () => {
  const created = (iso) => ({ seconds: Date.parse(day(iso)) / 1000 });
  const analytics = analyseJmcRegister({
    entries: [
      entry('a', {
        createdAt: created('2026-11-01'),
        history: [
          { stepName: 'Creation', action: 'Created', timestamp: day('2026-11-01') },
          approve('Verification of JMC', day('2026-11-03')),
          approve('Submission of JMC', day('2026-11-07')),
          approve('Certified JMC', day('2026-11-08')),
        ],
      }),
      entry('b', {
        createdAt: created('2026-11-02'),
        history: [approve('Verification of JMC', day('2026-11-06'))],
      }),
      entry('c', {
        createdAt: created('2026-11-05'),
        history: [
          approve('Verification of JMC', day('2026-11-09')),
          // Approved before the step it follows — a reordered workflow; no sample, not a negative one.
          approve('Submission of JMC', day('2026-11-08')),
        ],
      }),
      entry('d', { createdAt: created('2026-11-10') }),
      entry('r', {
        status: 'Rejected',
        createdAt: created('2026-11-01'),
        history: [approve('Verification of JMC', day('2026-11-30'))],
      }),
    ],
    steps,
    now: NOW,
  });
  assert.deepEqual(
    analytics.stageTimes.map((stage) => [stage.name, stage.averageDays, stage.cleared, stage.waiting]),
    [
      ['Verification of JMC', 3.3, 3, 1],
      ['Submission of JMC', 4, 1, 1],
      ['Certified JMC', 1, 1, 1],
    ],
  );
});

test('a step approved twice was cleared the second time', () => {
  const analytics = analyseJmcRegister({
    entries: [
      entry('a', {
        createdAt: day('2026-11-01'),
        history: [
          approve('Verification of JMC', day('2026-11-02')),
          { stepName: 'Submission of JMC', action: 'Reject', timestamp: day('2026-11-03') },
          approve('Verification of JMC', day('2026-11-06')),
        ],
      }),
    ],
    steps,
    now: NOW,
  });
  assert.equal(analytics.stageTimes[0].averageDays, 5);
});

test('with no workflow every live certificate is open and there is no pipeline', () => {
  const analytics = analyseJmcRegister({
    entries: [entry('a'), entry('b', { status: 'Rejected' })],
    steps: [],
    now: NOW,
  });
  assert.deepEqual(analytics.pipeline, []);
  assert.deepEqual(analytics.stageTimes, []);
  assert.equal(analytics.liveCount, 1);
  assert.equal(analytics.openCount, 1);
  assert.equal(
    analytics.ageing.reduce((sum, bucket) => sum + bucket.count, 0),
    1,
  );
});

test('an empty register analyses as empty, not as an error', () => {
  const analytics = analyseJmcRegister({ entries: [], steps, now: NOW });
  assert.equal(analytics.liveCount, 0);
  assert.equal(analytics.certifiedPct, null);
  assert.equal(analytics.oldestOpenDays, null);
  assert.equal(analytics.overdueCount, 0);
  assert.equal(analytics.ageing.length, 6);
  assert.ok(analytics.ageing.every((bucket) => bucket.count === 0 && bucket.value === 0));
  assert.deepEqual(
    analytics.pipeline.map((bar) => bar.count),
    [0, 0, 0, 0],
  );
  assert.deepEqual(
    analytics.stageTimes.map((stage) => stage.averageDays),
    [null, null, null],
  );
  assert.deepEqual(analytics.byScope, []);
  assert.equal(analytics.scopeField, 'Scope 1');
});
