import assert from 'node:assert/strict';
import test from 'node:test';

const {
  buildCivilAttention,
  buildCivilBoqLines,
  buildCivilCertifiedEvents,
  buildCivilHeadline,
  buildCivilProgressCurve,
  buildCivilSubcontractors,
  buildCivilToday,
  buildCivilWorkItems,
  civilBoqValue,
  measurementItemInScope,
  subcontractorByBoqItem,
} = await import('../src/lib/project-management-civil-progress.ts');

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const boqItems = [
  { id: 'c1', 'Scope 1': 'Switchyard', 'Scope 2': 'Civil', 'BOQ SL No': '1.1', Description: 'Equipment foundations', Unit: 'Cum', QTY: 100, 'Budget Price': 5000 },
  { id: 'c2', 'Scope 1': 'Switchyard', 'Scope 2': 'Civil', 'BOQ SL No': '2.1', Description: 'Cable trench', Unit: 'Rmt', QTY: 1000, 'Budget Price': 500 },
  { id: 's1', 'Scope 2': 'Supply', 'BOQ SL No': '9.1', Unit: 'Nos', QTY: 5, 'Budget Price': 100000 },
  { id: 'h1', 'Scope 2': 'Civil', 'BOQ SL No': 'A', Description: 'SECTION A — FOUNDATIONS' },
];

const dprEntry = (date, lines, extra = {}) => ({
  id: `civil-${date}`,
  scope: 'Civil',
  date,
  status: 'Submitted',
  lines: lines.map((line, index) => ({ id: `l${index}`, boqSlNo: '', description: '', unit: '', plannedQty: 0, ...line })),
  manpower: [],
  equipment: [],
  ...extra,
});

const target = (over) => ({
  id: 't', scope: 'Civil', boqItemId: 'c1', boqSlNo: '1.1', description: '', unit: 'Cum',
  periodType: 'Month', startDate: '2026-11-01', endDate: '2026-11-30', plannedQty: 30, ...over,
});

/* ── BOQ lines ──────────────────────────────────────────────────────────────────────────────── */

test('civil BOQ lines are the civil scope only, priced, without caption rows', () => {
  const lines = buildCivilBoqLines(boqItems);
  assert.deepEqual(lines.map((l) => l.id), ['c1', 'c2'], 'supply and the section header are both out');
  assert.equal(lines[0].value, 500_000);
  assert.equal(lines[1].value, 500_000);
  assert.equal(civilBoqValue(lines), 1_000_000);
  assert.equal(lines[0].civilKey, 'switchyard__civil__1.1', 'the key JMC items join on');
});

test('a stored total wins over recomputing quantity by rate', () => {
  const [line] = buildCivilBoqLines([
    { id: 'x', 'Scope 2': 'Civil', Unit: 'Cum', QTY: 10, 'Budget Price': 100, 'Total Amount': 1500 },
  ]);
  assert.equal(line.value, 1500);
});

/* ── Certified events ───────────────────────────────────────────────────────────────────────── */

test('certified events price each JMC by its own recorded rate and skip void ones', () => {
  const events = buildCivilCertifiedEvents([
    { jmcNo: 'J1', jmcDate: '2026-11-03', status: 'Approved', items: [{ rate: 5000, certifiedQty: 10 }] },
    { jmcNo: 'J2', jmcDate: '2026-11-10T00:00:00Z', status: 'Approved', items: [{ rate: 500, certifiedQty: 100 }] },
    { jmcNo: 'J3', jmcDate: '2026-11-11', status: 'Rejected', items: [{ rate: 5000, certifiedQty: 99 }] },
    { jmcNo: 'J4', status: 'Approved', items: [{ rate: 5000, certifiedQty: 5 }] },
  ]);
  assert.deepEqual(events.map((e) => [e.date, e.value]), [
    ['2026-11-03', 50_000],
    ['2026-11-10', 50_000],
  ], 'a timestamped date is trimmed to its day; undated and rejected entries are dropped');
});

/* ── The S-curve ────────────────────────────────────────────────────────────────────────────── */

test('the curve is cumulative from the start of the project, not from the start of the window', () => {
  const lines = buildCivilBoqLines(boqItems);
  const curve = buildCivilProgressCurve({
    lines,
    entries: [
      dprEntry('2026-10-20', [{ boqItemId: 'c1', actualQty: 10 }]),
      dprEntry('2026-11-03', [{ boqItemId: 'c1', actualQty: 10 }]),
    ],
    targets: [],
    certifiedEvents: [],
    periodType: 'Week',
    // The window starts in November, after the first entry.
    range: { startDate: '2026-11-02', endDate: '2026-11-08' },
  });
  assert.equal(curve.length, 1);
  // 20 Cum × 5000 = 100,000 of a 1,000,000 BOQ — the October entry still counts.
  assert.equal(curve[0].actualValue, 100_000);
  assert.equal(curve[0].actualPct, 10);
});

test('the curve prices all three series and pro-rates the plan by day', () => {
  const lines = buildCivilBoqLines(boqItems);
  const curve = buildCivilProgressCurve({
    lines,
    entries: [dprEntry('2026-11-05', [{ boqItemId: 'c1', actualQty: 6 }])],
    // 30 Cum across all 30 days of November = 1 Cum/day.
    targets: [target({})],
    certifiedEvents: [{ date: '2026-11-04', value: 25_000 }],
    periodType: 'Day',
    range: { startDate: '2026-11-05', endDate: '2026-11-05' },
  });
  // 5 days elapsed × 1 Cum × 5000 = 25,000.
  assert.equal(curve[0].plannedValue, 25_000);
  assert.equal(curve[0].actualValue, 30_000);
  assert.equal(curve[0].certifiedValue, 25_000);
  assert.equal(curve[0].actualPct, 3);
  assert.equal(curve[0].plannedPct, 2.5);
});

test('a BOQ with no value gives null shares rather than dividing by zero', () => {
  const curve = buildCivilProgressCurve({
    lines: [],
    entries: [],
    targets: [],
    certifiedEvents: [],
    periodType: 'Day',
    range: { startDate: '2026-11-05', endDate: '2026-11-05' },
  });
  assert.equal(curve[0].actualPct, null);
  assert.equal(curve[0].plannedPct, null);
});

/* ── Headline ───────────────────────────────────────────────────────────────────────────────── */

test('the headline compares actual against what the plan says should be done by today', () => {
  const lines = buildCivilBoqLines(boqItems);
  const headline = buildCivilHeadline({
    lines,
    entries: [dprEntry('2026-11-05', [{ boqItemId: 'c1', actualQty: 4 }])],
    targets: [target({})],
    jmcEntries: [
      { jmcNo: 'J1', jmcDate: '2026-11-04', status: 'Approved', items: [{ rate: 5000, certifiedQty: 2 }] },
      { jmcNo: 'J2', jmcDate: '2026-11-05', status: 'Submitted', items: [{ rate: 5000, certifiedQty: 0 }] },
    ],
    today: '2026-11-05',
  });
  assert.equal(headline.actualValue, 20_000);
  assert.equal(headline.actualPct, 2);
  assert.equal(headline.plannedToDateValue, 25_000, '5 of November\'s 30 days');
  assert.equal(headline.plannedToDatePct, 2.5);
  assert.equal(headline.gapPoints, -0.5);
  assert.equal(headline.tone, 'warn', 'behind, but not by more than 8 points');
  assert.equal(headline.certifiedValue, 10_000);
  assert.equal(headline.openMeasurementCount, 1, 'the submitted JMC is not yet certified');
});

test('more than eight points behind reads as bad, and ahead reads as on track', () => {
  const lines = buildCivilBoqLines(boqItems);
  const base = { lines, jmcEntries: [], today: '2026-11-30' };
  const behind = buildCivilHeadline({
    ...base,
    entries: [],
    targets: [target({ plannedQty: 100 })],
  });
  assert.equal(behind.gapPoints, -50);
  assert.equal(behind.tone, 'bad');

  const ahead = buildCivilHeadline({
    ...base,
    entries: [dprEntry('2026-11-10', [{ boqItemId: 'c1', actualQty: 50 }])],
    targets: [target({ plannedQty: 30 })],
  });
  assert.equal(ahead.tone, 'ok');
});

test('a project with no plan at all reports no gap rather than a false one', () => {
  const headline = buildCivilHeadline({
    lines: [],
    entries: [],
    targets: [],
    jmcEntries: [],
    today: '2026-11-05',
  });
  assert.equal(headline.gapPoints, null);
  assert.equal(headline.tone, 'idle');
});

/* ── Work items ─────────────────────────────────────────────────────────────────────────────── */

test('work items carry their own plan tick and the worst shortfall sorts first', () => {
  const lines = buildCivilBoqLines(boqItems);
  const items = buildCivilWorkItems({
    lines,
    entries: [dprEntry('2026-11-05', [
      { boqItemId: 'c1', actualQty: 20 },
      { boqItemId: 'c2', actualQty: 500 },
    ])],
    targets: [
      target({ id: 't1', boqItemId: 'c1', plannedQty: 60 }),
      target({ id: 't2', boqItemId: 'c2', unit: 'Rmt', plannedQty: 600 }),
    ],
    jmcEntries: [],
    workOrders: [
      { workOrderNo: 'WO/1', subcontractorName: 'Maa Tarini', status: 'Active', items: [{ boqItemId: 'c1' }] },
    ],
    today: '2026-11-30',
  });
  assert.equal(items.length, 2);
  // c1: 20 of 100 = 20% done against a 60% plan → 40 points behind, worse than c2's 10.
  assert.equal(items[0].id, 'c1');
  assert.equal(items[0].progressPct, 20);
  assert.equal(items[0].planPct, 60);
  assert.equal(items[0].gapPoints, -40);
  assert.equal(items[0].statusLabel, 'Behind');
  assert.equal(items[0].subcontractorName, 'Maa Tarini');
  assert.equal(items[1].subcontractorName, '', 'c2 has no work order');
});

test('a planned line with nothing done reads as not started, not merely behind', () => {
  const lines = buildCivilBoqLines(boqItems);
  const [item] = buildCivilWorkItems({
    lines,
    entries: [],
    targets: [target({ plannedQty: 30 })],
    jmcEntries: [],
    workOrders: [],
    today: '2026-11-30',
  });
  assert.equal(item.statusLabel, 'Not started');
  assert.equal(item.tone, 'bad');
});

test('work items join JMC certification on the composite key, not on a BOQ item id', () => {
  const lines = buildCivilBoqLines(boqItems);
  const [item] = buildCivilWorkItems({
    lines,
    entries: [],
    targets: [],
    jmcEntries: [
      {
        jmcNo: 'J1', jmcDate: '2026-11-04', status: 'Approved',
        items: [{ 'Scope 1': 'Switchyard', 'Scope 2': 'Civil', boqSlNo: '1.1', certifiedQty: 12, rate: 5000 }],
      },
    ],
    workOrders: [],
    today: '2026-11-30',
  });
  assert.equal(item.id, 'c1');
  assert.equal(item.certifiedQty, 12);
});

test('lines with nothing planned, done or certified are left out of the list', () => {
  const items = buildCivilWorkItems({
    lines: buildCivilBoqLines(boqItems),
    entries: [],
    targets: [],
    jmcEntries: [],
    workOrders: [],
    today: '2026-11-30',
  });
  assert.deepEqual(items, []);
});

/* ── Today on site ──────────────────────────────────────────────────────────────────────────── */

test('today on site falls back to the last filed day and says it is not today', () => {
  const snapshot = buildCivilToday(
    [
      dprEntry('2026-11-03', [{ boqItemId: 'c1', actualQty: 8, unit: 'Cum', description: 'Equipment foundations' }], {
        manpower: [{ id: 'm1', trade: 'Mason', count: 30 }, { id: 'm2', trade: 'Helper', count: 16 }],
        equipment: [{ id: 'e1', name: 'Mixer', deployed: 1 }, { id: 'e2', name: 'Crane', deployed: 0 }],
        weather: 'Clear',
      }),
      dprEntry('2026-11-01', [{ boqItemId: 'c1', actualQty: 99 }]),
    ],
    '2026-11-05',
  );
  assert.equal(snapshot.date, '2026-11-03');
  assert.equal(snapshot.isToday, false);
  assert.equal(snapshot.manpower, 46);
  assert.equal(snapshot.equipmentCount, 1, 'plant with none deployed is not on site');
  assert.equal(snapshot.weather, 'Clear');
  assert.equal(snapshot.headlineQty, 8);
  assert.equal(snapshot.headlineUnit, 'Cum');
});

test('today on site ignores days after today and returns null when nothing is filed', () => {
  assert.equal(buildCivilToday([dprEntry('2026-12-01', [])], '2026-11-05'), null);
  assert.equal(buildCivilToday([], '2026-11-05'), null);
});

/* ── Subcontractors ─────────────────────────────────────────────────────────────────────────── */

test('subcontractor roll-up excludes cancelled orders and retention bills', () => {
  const rows = buildCivilSubcontractors(
    [
      { workOrderNo: 'WO/1', subcontractorName: 'Maa Tarini', status: 'Active', totalAmount: 1_000_000, items: [{ boqItemId: 'c1' }] },
      { workOrderNo: 'WO/2', subcontractorName: 'Maa Tarini', status: 'Active', totalAmount: 500_000, items: [] },
      { workOrderNo: 'WO/3', subcontractorName: 'Biswal', status: 'Cancelled', totalAmount: 900_000, items: [] },
    ],
    [
      { billNo: 'B/1', status: 'Completed', totalAmount: 300_000, subcontractorName: 'Maa Tarini' },
      { billNo: 'B/R', status: 'Completed', totalAmount: 100_000, isRetentionBill: true, subcontractorName: 'Maa Tarini' },
      { billNo: 'B/X', status: 'Rejected', totalAmount: 999, subcontractorName: 'Maa Tarini' },
    ],
  );
  assert.equal(rows.length, 1, 'the cancelled order leaves Biswal with nothing');
  assert.equal(rows[0].workOrderCount, 2);
  assert.equal(rows[0].orderedValue, 1_500_000);
  assert.equal(rows[0].billedValue, 300_000);
  assert.equal(rows[0].billedPct, 20);
});

test('the BOQ line holder is the first live work order that covers it', () => {
  const holders = subcontractorByBoqItem([
    { subcontractorName: 'Cancelled Co', status: 'Cancelled', items: [{ boqItemId: 'c1' }] },
    { subcontractorName: 'Maa Tarini', status: 'Active', items: [{ boqItemId: 'c1' }] },
    { subcontractorName: 'Biswal', status: 'Active', items: [{ boqItemId: 'c1' }] },
  ]);
  assert.equal(holders.get('c1'), 'Maa Tarini');
});

/* ── Attention ──────────────────────────────────────────────────────────────────────────────── */

test('attention leads with the bad news and flags a missing daily log', () => {
  const headline = { openMeasurementCount: 2 };
  const workItems = [
    { description: 'Roads', boqSlNo: '5.1', statusLabel: 'Not started', gapPoints: -30, doneQty: 0, planPct: 30, subcontractorName: '' },
    { description: 'Trench', boqSlNo: '2.1', statusLabel: 'Behind', gapPoints: -12, doneQty: 5, planPct: 40, subcontractorName: 'Biswal' },
  ];
  const items = buildCivilAttention({
    today: { date: '2026-11-04', isToday: false },
    headline,
    workItems,
    todayDate: '2026-11-05',
  });
  assert.equal(items.some((i) => i.id === 'dpr-missing'), true);
  assert.equal(items[0].tone, 'bad', 'bad sorts above warn');
  assert.equal(items.some((i) => i.id === 'jmc-open'), true);
  assert.equal(items.some((i) => i.id === 'unassigned'), true, 'Roads is planned with no work order');
});

test('a day that is logged raises no missing-log warning', () => {
  const items = buildCivilAttention({
    today: { date: '2026-11-05', isToday: true },
    headline: { openMeasurementCount: 0 },
    workItems: [],
    todayDate: '2026-11-05',
  });
  assert.deepEqual(items, []);
});

/* ── Scopes: the Erection hub ───────────────────────────────────────────────────────────────── */

const erectionBoq = [
  ...boqItems,
  { id: 'e1', 'Scope 1': 'Line', 'Scope 2': 'Erection', 'BOQ SL No': '3.1', Description: 'Tower erection', Unit: 'MT', QTY: 200, 'Budget Price': 10_000 },
  { id: 'e2', 'Scope 1': 'Line', 'Scope 2': ' erection ', 'BOQ SL No': '3.2', Description: 'Stringing', Unit: 'Km', QTY: 10, 'Budget Price': 100_000 },
  { id: 'eh', 'Scope 2': 'Erection', 'BOQ SL No': 'B', Description: 'SECTION B — ERECTION' },
];

const erectionEntry = (date, lines, extra = {}) => ({
  ...dprEntry(date, lines, extra),
  id: `erection-${date}`,
  scope: 'Erection',
});

const erectionTarget = (over = {}) =>
  target({ id: 'te', scope: 'Erection', boqItemId: 'e1', boqSlNo: '3.1', unit: 'MT', plannedQty: 60, ...over });

test('a scope reads its own BOQ lines, and no scope still means civil', () => {
  const lines = buildCivilBoqLines(erectionBoq, 'Erection');
  assert.deepEqual(lines.map((l) => l.id), ['e1', 'e2'], 'the caption row is out; Scope 2 is matched trimmed and case-blind');
  assert.equal(civilBoqValue(lines), 3_000_000);
  assert.equal(lines[0].civilKey, 'line__erection__3.1');
  assert.deepEqual(buildCivilBoqLines(erectionBoq).map((l) => l.id), ['c1', 'c2']);
  assert.deepEqual(buildCivilBoqLines(erectionBoq, 'Civil').map((l) => l.id), ['c1', 'c2']);
});

test('erection figures count erection entries and projections only, and civil ignores them', () => {
  const entries = [
    dprEntry('2026-11-05', [{ boqItemId: 'c1', actualQty: 4 }]),
    erectionEntry('2026-11-05', [{ boqItemId: 'e1', actualQty: 20 }]),
  ];
  const targets = [target({}), erectionTarget()];

  const erection = buildCivilHeadline({
    lines: buildCivilBoqLines(erectionBoq, 'Erection'),
    entries,
    targets,
    jmcEntries: [],
    today: '2026-11-05',
    scope: 'Erection',
  });
  assert.equal(erection.boqValue, 3_000_000);
  assert.equal(erection.actualValue, 200_000, '20 MT × 10,000; the civil day is not erection work');
  assert.equal(erection.plannedToDateValue, 100_000, '5 of November\'s 30 days of 60 MT');
  assert.equal(erection.actualPct, 6.7);
  assert.equal(erection.plannedToDatePct, 3.3);

  const civil = buildCivilHeadline({
    lines: buildCivilBoqLines(erectionBoq),
    entries,
    targets,
    jmcEntries: [],
    today: '2026-11-05',
  });
  assert.equal(civil.actualValue, 20_000, 'the erection day is not civil work');
  assert.equal(civil.plannedToDateValue, 25_000);

  const curve = buildCivilProgressCurve({
    lines: buildCivilBoqLines(erectionBoq, 'Erection'),
    entries,
    targets,
    certifiedEvents: [],
    periodType: 'Day',
    range: { startDate: '2026-11-05', endDate: '2026-11-05' },
    scope: 'Erection',
  });
  assert.equal(curve[0].actualValue, 200_000);
  assert.equal(curve[0].plannedValue, 100_000);
});

test('a JMC item counts for the scope of the line it measures; a scope-less one stays with civil', () => {
  assert.equal(measurementItemInScope({ 'Scope 2': 'Erection' }, 'Erection'), true);
  assert.equal(measurementItemInScope({ scope2: 'ERECTION' }, 'Erection'), true, 'any spelling of the key, any case');
  assert.equal(measurementItemInScope({ 'Scope 2': 'Erection' }, 'Civil'), false);
  assert.equal(measurementItemInScope({ 'Scope 2': 'Supply' }, 'Civil'), false);
  assert.equal(measurementItemInScope({}, 'Civil'), true, 'saved before scopes, when the register was civil');
  assert.equal(measurementItemInScope({}, 'Erection'), false);
});

const mixedJmcs = [
  {
    jmcNo: 'J1', jmcDate: '2026-11-04', status: 'Approved',
    items: [
      { 'Scope 1': 'Switchyard', 'Scope 2': 'Civil', boqSlNo: '1.1', rate: 5000, certifiedQty: 2 },
      { 'Scope 1': 'Line', 'Scope 2': 'Erection', boqSlNo: '3.1', rate: 10_000, certifiedQty: 5 },
    ],
  },
  { jmcNo: 'J2', jmcDate: '2026-11-05', status: 'Submitted', items: [{ 'Scope 2': 'Erection', boqSlNo: '3.2', rate: 100_000, certifiedQty: 0 }] },
  { jmcNo: 'J3', jmcDate: '2026-11-05', status: 'Approved', items: [{ rate: 1000, certifiedQty: 3 }] },
  { jmcNo: 'J4', jmcDate: '2026-11-05', status: 'Draft', items: [] },
];

test('certified value and JMC counts follow the scope when one is given', () => {
  const events = (scope) => buildCivilCertifiedEvents(mixedJmcs, scope).map((e) => [e.date, e.value]);
  assert.deepEqual(events('Erection'), [['2026-11-04', 50_000]]);
  assert.deepEqual(events('Civil'), [['2026-11-04', 10_000], ['2026-11-05', 3_000]]);
  assert.deepEqual(events(undefined), [['2026-11-04', 60_000], ['2026-11-05', 3_000]], 'no scope prices every item, as before');

  const headline = (scope, lines) =>
    buildCivilHeadline({ lines, entries: [], targets: [], jmcEntries: mixedJmcs, today: '2026-11-05', ...(scope ? { scope } : {}) });

  const erection = headline('Erection', buildCivilBoqLines(erectionBoq, 'Erection'));
  assert.equal(erection.certifiedValue, 50_000);
  assert.equal(erection.certifiedEntryCount, 2, 'J1 has an erection item; J2 is erection only');
  assert.equal(erection.openMeasurementCount, 1, 'the submitted erection JMC');

  const civil = headline('Civil', buildCivilBoqLines(erectionBoq));
  assert.equal(civil.certifiedValue, 13_000, 'the civil item and the scope-less one');
  assert.equal(civil.certifiedEntryCount, 3, 'J1, the scope-less J3 and the empty J4');
  assert.equal(civil.openMeasurementCount, 1, 'the empty draft; the submitted JMC is erection');

  const legacy = headline(undefined, buildCivilBoqLines(erectionBoq));
  assert.equal(legacy.certifiedValue, 63_000);
  assert.equal(legacy.certifiedEntryCount, 4);
  assert.equal(legacy.openMeasurementCount, 2);
});

test('includeIdle lists the whole BOQ, with the untouched lines as not planned', () => {
  const input = {
    lines: buildCivilBoqLines(erectionBoq, 'Erection'),
    entries: [erectionEntry('2026-11-05', [{ boqItemId: 'e1', actualQty: 20 }])],
    targets: [erectionTarget()],
    jmcEntries: [],
    workOrders: [{ workOrderNo: 'WO/9', subcontractorName: 'Tower Co', status: 'Active', items: [{ boqItemId: 'e2' }] }],
    today: '2026-11-30',
    scope: 'Erection',
  };
  const items = buildCivilWorkItems({ ...input, includeIdle: true });
  assert.deepEqual(items.map((i) => i.id), ['e1', 'e2'], 'the line under way first, the idle one after');
  const [worked, idle] = items;
  assert.equal(worked.doneQty, 20);
  assert.equal(worked.planPct, 30, 'all of November\'s 60 MT of 200');
  assert.equal(worked.statusLabel, 'Behind');
  assert.equal(worked.value, 2_000_000);
  assert.equal(worked.rate, 10_000);
  assert.equal(idle.statusLabel, 'Not planned');
  assert.equal(idle.tone, 'idle');
  assert.equal(idle.doneQty, 0);
  assert.equal(idle.progressPct, 0);
  assert.equal(idle.planPct, null);
  assert.equal(idle.gapPoints, null);
  assert.equal(idle.value, 1_000_000);
  assert.equal(idle.rate, 100_000);
  assert.equal(idle.subcontractorName, 'Tower Co', 'a work order with no progress yet still names its holder');

  assert.deepEqual(buildCivilWorkItems(input).map((i) => i.id), ['e1'], 'without includeIdle, only the line under way');
});

test('an idle line with no quantity has no progress share', () => {
  const [item] = buildCivilWorkItems({
    lines: buildCivilBoqLines([{ id: 'ls', 'Scope 2': 'Erection', Unit: 'LS', QTY: 0, 'Total Amount': 50_000 }], 'Erection'),
    entries: [],
    targets: [],
    jmcEntries: [],
    workOrders: [],
    today: '2026-11-30',
    scope: 'Erection',
    includeIdle: true,
  });
  assert.equal(item.statusLabel, 'Not planned');
  assert.equal(item.progressPct, null);
  assert.equal(item.value, 50_000);
});

test('today on site reads the scope it is asked for', () => {
  const entries = [
    dprEntry('2026-11-05', [{ boqItemId: 'c1', actualQty: 8 }], { manpower: [{ id: 'm1', trade: 'Mason', count: 30 }] }),
    erectionEntry('2026-11-04', [{ boqItemId: 'e1', actualQty: 12, unit: 'MT', description: 'Tower erection' }], {
      manpower: [{ id: 'm2', trade: 'Fitter', count: 18 }],
    }),
  ];
  const erection = buildCivilToday(entries, '2026-11-05', true, 'Erection');
  assert.equal(erection.date, '2026-11-04');
  assert.equal(erection.isToday, false, 'the civil log today does not count for erection');
  assert.equal(erection.manpower, 18);
  assert.equal(erection.headlineQty, 12);
  assert.equal(erection.headlineUnit, 'MT');

  const civil = buildCivilToday(entries, '2026-11-05');
  assert.equal(civil.date, '2026-11-05');
  assert.equal(civil.isToday, true);
  assert.equal(civil.manpower, 30);
});
