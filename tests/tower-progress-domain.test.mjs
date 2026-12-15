import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_ROUTE_SEGMENTS,
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  TOWER_ACTIVITIES,
  TOWER_ACTIVITY_DEFINITIONS,
  TOWER_ACTIVITY_LIST,
  applyTowerActivityConfig,
  cleanCustomFieldValues,
  defaultTowerActivityConfig,
  formatCustomFieldValue,
  makeTowerConfigKey,
  parseCustomFieldInput,
  parseFlexibleDateKey,
  photoKindLabel,
  towerFieldSetting,
  validateCustomFieldValues,
  activityFromRouteSegment,
  activityStatusCredit,
  addDaysToKey,
  calculateTowerProgressSummary,
  canTransitionActivity,
  compareTowers,
  computeTowerProgressPct,
  daysInCurrentStatus,
  emptyTowerActivities,
  formatKm,
  formatTowerDate,
  hasCompleteEvidence,
  isEvidenceClientReady,
  isoWeekNumber,
  missingRequiredPhotoKinds,
  parseTowerSequence,
  readActivityStatus,
  readTower,
  resolveTowerProgressSettings,
  validateTowerDraft,
  validateTowerProgressSettings,
  validateTowerProgressUpdate,
  weekStartKey,
  TOWER_ACTIVITY_STATUSES,
  nextActivityStatuses,
  statusesForMode,
  statusesInUse,
  activityFormUse,
  projectFormUse,
} from '../src/lib/project-management-tower-progress.ts';
import {
  buildBeforeAfterRows,
  buildCompletedTowerReport,
  buildDailyProgressReport,
  buildDelayedReport,
  buildMissingEvidenceReport,
  buildPendingReport,
  buildPeriodProgressReport,
  buildTowerStatusRows,
  filterTowers,
  recomputeActivityState,
  selectReportPhoto,
  towerReportById,
  towerReports,
} from '../src/lib/project-management-tower-reports.ts';
import {
  buildTowerRouteMap,
  haversineKm,
  routeStatusOf,
} from '../src/lib/project-management-tower-map.ts';
import {
  detectDelimiter,
  parseDelimitedText,
  parseTowerImportRows,
} from '../src/lib/project-management-tower-import.ts';

const SETTINGS = DEFAULT_TOWER_PROGRESS_SETTINGS;

/** Builds a tower whose activities carry the given statuses; everything else is Not Started. */
const makeTower = (towerNo, statuses = {}, extra = {}) => {
  const activities = emptyTowerActivities();
  Object.entries(statuses).forEach(([activity, value]) => {
    activities[activity] = {
      ...activities[activity],
      ...(typeof value === 'string' ? { status: value } : value),
    };
  });
  return {
    id: `id-${towerNo}`,
    towerNo,
    sequence: parseTowerSequence(towerNo),
    activities,
    overallProgressPct: 0,
    ...extra,
  };
};

const makeUpdate = (overrides = {}) => ({
  id: 'u1',
  towerId: 'id-T-01',
  towerNo: 'T-01',
  activity: 'foundation',
  fromStatus: 'In Progress',
  toStatus: 'Completed',
  progressDate: '2026-08-10',
  photos: [],
  verificationState: 'Approved',
  createdBy: 'user-1',
  createdByName: 'Engineer 01',
  ...overrides,
});

const photo = (id, kind, extra = {}) => ({
  id,
  kind,
  fileName: `${id}.jpg`,
  url: `https://example.test/${id}.jpg`,
  storagePath: `path/${id}.jpg`,
  mimeType: 'image/jpeg',
  fileSize: 1024,
  gps: null,
  ...extra,
});

/* ── Progress (equal shares) ────────────────────────────────────────────────────────────────── */

test('every activity counts the same: complete earns a full share, started half', () => {
  // Weights were removed on 2026-12-02 ("dont keep % wise, just keep it simple").
  const complete = 'Completed';
  const t01 = makeTower('T-01', {
    survey: complete, row: complete, foundation: complete,
    erection: complete, stringing: complete, opgw: complete,
  });
  const t02 = makeTower('T-02', {
    survey: complete, row: complete, foundation: complete,
    erection: complete, stringing: 'In Progress', opgw: 'In Progress',
  });
  const t03 = makeTower('T-03', {
    survey: complete, row: complete, foundation: complete,
    erection: 'In Progress',
  });
  const t04 = makeTower('T-04', { survey: complete });

  assert.equal(computeTowerProgressPct(t01), 100);
  assert.equal(computeTowerProgressPct(t02), 83, '4 done + 2 half of 6');
  assert.equal(computeTowerProgressPct(t03), 58, '3 done + 1 half of 6');
  assert.equal(computeTowerProgressPct(t04), 17, '1 of 6');
  assert.equal(computeTowerProgressPct(makeTower('T-05')), 0);
});

test('a switched-off activity leaves the count, so the rest still reach 100', () => {
  const config = defaultTowerActivityConfig().map((activity) =>
    activity.key === 'opgw' ? { ...activity, enabled: false } : activity,
  );
  applyTowerActivityConfig(config);
  try {
    const tower = makeTower('T-10', {
      survey: 'Completed', row: 'Completed', foundation: 'Completed',
      erection: 'Completed', stringing: 'Completed',
    });
    assert.equal(computeTowerProgressPct(tower), 100);
  } finally {
    applyTowerActivityConfig(defaultTowerActivityConfig());
  }
});

test('the six activities run in the order the site records them', () => {
  assert.deepEqual(TOWER_ACTIVITIES, ['survey', 'row', 'foundation', 'erection', 'stringing', 'opgw']);
  assert.deepEqual(
    TOWER_ACTIVITIES.map((activity) => TOWER_ACTIVITY_DEFINITIONS[activity].shortLabel),
    ['Survey', 'ROW', 'Foundation', 'Erection', 'Conductor-Stringing', 'OPGW-Stringing'],
  );
  assert.equal(TOWER_ACTIVITY_DEFINITIONS.erection.prerequisite, 'foundation');
  assert.ok(
    TOWER_ACTIVITY_DEFINITIONS.erection.optionalPhotoKinds.includes('structure-assembled'),
    'erection offers the assembly photographs it absorbed',
  );
});

test('status credit distinguishes stopped work from paused work', () => {
  assert.equal(activityStatusCredit('Completed'), 1);
  assert.equal(activityStatusCredit('Under Verification'), 1, 'built is built, signature or not');
  assert.equal(activityStatusCredit('Approved'), 1);
  assert.equal(activityStatusCredit('In Progress'), 0.5);
  assert.equal(activityStatusCredit('Hold'), 0.5, 'started then paused');
  assert.equal(activityStatusCredit('Blocked'), 0, 'a blocked ROW has produced nothing');
  assert.equal(activityStatusCredit('Rejected'), 0, 'rejected work must be redone');
  assert.equal(activityStatusCredit('Not Started'), 0);
});

/* ── Transitions ────────────────────────────────────────────────────────────────────────────── */

test('status only moves along allowed transitions', () => {
  assert.ok(canTransitionActivity('In Progress', 'Completed'));
  assert.ok(canTransitionActivity('Completed', 'Under Verification'));
  assert.ok(canTransitionActivity('Under Verification', 'Rejected'));
  assert.ok(canTransitionActivity('Rejected', 'In Progress'));
  assert.ok(canTransitionActivity('Blocked', 'In Progress'));
  assert.ok(canTransitionActivity('Completed', 'Completed'), 'a no-op re-save is allowed');

  assert.equal(canTransitionActivity('Completed', 'Not Started'), false, 'no silent un-completion');
  assert.equal(canTransitionActivity('Not Started', 'Completed'), false, 'must pass through work');
  assert.equal(canTransitionActivity('Approved', 'In Progress'), false, 'reopen via verification');
});

test('"Ready" is retired: stored as a status it reads as Not Started', () => {
  assert.equal(TOWER_ACTIVITY_STATUSES.includes('Ready'), false);
  assert.equal(readActivityStatus('Ready'), 'Not Started');
  assert.equal(readActivityStatus('nonsense'), 'Not Started');
  assert.equal(readActivityStatus('Hold'), 'Hold');
  const tower = readTower('t1', { towerNo: 'T-01', activities: { erection: { status: 'Ready' } } });
  assert.equal(tower.activities.erection.status, 'Not Started');
});

test('"Completed only" is one step, and can be taken back', () => {
  assert.deepEqual(statusesForMode('completeOnly'), ['Not Started', 'Completed']);
  assert.deepEqual(nextActivityStatuses('Not Started', 'completeOnly'), ['Completed']);
  assert.ok(canTransitionActivity('Not Started', 'Completed', 'completeOnly'));
  assert.ok(canTransitionActivity('Completed', 'Not Started', 'completeOnly'), 'a mistaken tick is undone');
  assert.equal(canTransitionActivity('Not Started', 'In Progress', 'completeOnly'), false);
  assert.equal(canTransitionActivity('Completed', 'Under Verification', 'completeOnly'), false);
  // A status left from the full flow moves straight on to the style's own steps.
  assert.deepEqual(nextActivityStatuses('Hold', 'completeOnly'), ['Completed', 'Not Started']);
  assert.deepEqual(nextActivityStatuses('Approved', 'completeOnly'), ['Completed', 'Not Started']);
});

test('"Start and complete" records when work starts and when it is completed', () => {
  assert.deepEqual(statusesForMode('startComplete'), ['Not Started', 'In Progress', 'Completed']);
  assert.deepEqual(nextActivityStatuses('Not Started', 'startComplete'), ['In Progress']);
  assert.deepEqual(nextActivityStatuses('In Progress', 'startComplete'), ['Completed', 'Not Started']);
  assert.equal(canTransitionActivity('Not Started', 'Completed', 'startComplete'), false, 'start first');
  assert.equal(canTransitionActivity('In Progress', 'Hold', 'startComplete'), false);
  assert.ok(canTransitionActivity('Completed', 'In Progress', 'startComplete'));
});

test('the progress form follows the activity\'s recording style', () => {
  const config = defaultTowerActivityConfig().map((activity) =>
    activity.key === 'survey' ? { ...activity, recording: 'completeOnly' } : activity,
  );
  applyTowerActivityConfig(config);
  try {
    assert.equal(TOWER_ACTIVITY_DEFINITIONS.survey.recording, 'completeOnly');
    assert.equal(TOWER_ACTIVITY_DEFINITIONS.row.recording, 'full');
    const base = {
      activity: 'survey', progressDate: '2026-12-01', remarks: '', reason: '',
      photoKinds: ['survey-location'], customFields: {},
    };
    const context = {
      tower: makeTower('T-01'),
      settings: { evidenceEnforcement: 'warn', requireGps: false },
      today: new Date('2026-12-02T00:00:00'),
    };
    const straight = validateTowerProgressUpdate({ ...base, fromStatus: 'Not Started', toStatus: 'Completed' }, context);
    assert.equal(straight.errors.some((error) => /cannot move/.test(error)), false);
    const started = validateTowerProgressUpdate({ ...base, fromStatus: 'Not Started', toStatus: 'In Progress' }, context);
    assert.ok(started.errors.some((error) => /cannot move from Not Started to In Progress\. Allowed: Completed\./.test(error)));

    // The register's filters list only the statuses in use, plus any a tower still holds.
    const onHold = makeTower('T-02', { survey: 'Hold' });
    const surveyOnly = [TOWER_ACTIVITY_DEFINITIONS.survey];
    assert.deepEqual(statusesInUse([], surveyOnly), ['Not Started', 'Completed']);
    assert.deepEqual(statusesInUse([onHold], surveyOnly), ['Not Started', 'Completed', 'Hold']);
  } finally {
    applyTowerActivityConfig(defaultTowerActivityConfig());
  }
});

test('a stored recording style is read, an unknown one falls back to the full flow', () => {
  const resolved = resolveTowerProgressSettings({
    activities: [
      { key: 'survey', recording: 'completeOnly' },
      { key: 'row', recording: 'startComplete' },
      { key: 'foundation', recording: 'nonsense' },
      { key: 'c-testing-zz99', label: 'Testing' },
    ],
  });
  assert.deepEqual(
    resolved.activities.map((activity) => activity.recording),
    ['completeOnly', 'startComplete', 'full', 'full'],
  );
  assert.deepEqual(defaultTowerActivityConfig().map((activity) => activity.recording), Array(6).fill('full'));
});

/* ── Evidence enforcement ───────────────────────────────────────────────────────────────────── */

const foundationTower = () =>
  makeTower('T-37', { survey: 'Completed', row: 'Completed', foundation: 'In Progress' });

test('block enforcement refuses a completion missing its photographs', () => {
  const result = validateTowerProgressUpdate(
    {
      activity: 'foundation',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-08-10',
      remarks: '',
      reason: '',
      photoKinds: ['excavation'],
    },
    {
      tower: foundationTower(),
      settings: { evidenceEnforcement: 'block', requireGps: false },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /cannot be completed without photographic evidence/);
  assert.match(result.errors[0], /Reinforcement/);
  assert.match(result.errors[0], /Concreting/);
  assert.equal(result.evidenceShortfall, false);
});

test('warn enforcement records the completion but flags the shortfall', () => {
  const result = validateTowerProgressUpdate(
    {
      activity: 'foundation',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-08-10',
      remarks: '',
      reason: '',
      photoKinds: ['excavation'],
    },
    {
      tower: foundationTower(),
      settings: { evidenceEnforcement: 'warn', requireGps: false },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.equal(result.errors.length, 0);
  assert.equal(result.evidenceShortfall, true);
  assert.ok(result.warnings.some((w) => /No Evidence report/.test(w)));
});

test('photographs already on the activity satisfy the requirement', () => {
  const tower = makeTower('T-37', {
    survey: 'Completed',
    row: 'Completed',
    foundation: {
      status: 'In Progress',
      presentPhotoKinds: ['excavation', 'reinforcement', 'concreting'],
    },
  });
  const result = validateTowerProgressUpdate(
    {
      activity: 'foundation',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-08-10',
      remarks: '',
      reason: '',
      photoKinds: ['foundation-complete'],
    },
    {
      tower,
      settings: { evidenceEnforcement: 'block', requireGps: false },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('evidence is only checked when a completion is claimed', () => {
  const result = validateTowerProgressUpdate(
    {
      activity: 'foundation',
      fromStatus: 'Not Started',
      toStatus: 'In Progress',
      progressDate: '2026-08-10',
      remarks: '',
      reason: '',
      photoKinds: [],
    },
    {
      tower: makeTower('T-37', { survey: 'Completed', row: 'Completed' }),
      settings: { evidenceEnforcement: 'block', requireGps: false },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.deepEqual(result.errors, [], 'nobody needs four photographs to say work started');
});

test('out-of-sequence work warns but is never refused', () => {
  const result = validateTowerProgressUpdate(
    {
      activity: 'erection',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-08-20',
      remarks: '',
      reason: '',
      photoKinds: ['erection-progress', 'tower-complete'],
    },
    {
      tower: makeTower('T-45', { erection: 'In Progress' }), // foundation still Not Started
      settings: { evidenceEnforcement: 'block', requireGps: false },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some((w) => /out of sequence/.test(w)));
});

test('span activities need a length, a reason is required to block, and future dates are refused', () => {
  const base = {
    activity: 'stringing',
    fromStatus: 'In Progress',
    toStatus: 'Completed',
    progressDate: '2026-08-20',
    remarks: '',
    reason: '',
    photoKinds: ['conductor-pulling', 'span-complete'],
  };
  const options = {
    tower: makeTower('T-50', { erection: 'Completed', stringing: 'In Progress' }),
    settings: { evidenceEnforcement: 'block', requireGps: false },
    today: new Date('2026-08-24T00:00:00'),
  };

  const noQty = validateTowerProgressUpdate(base, options);
  assert.ok(noQty.errors.some((e) => /measured per span/.test(e)));

  const withQty = validateTowerProgressUpdate({ ...base, quantityM: 320 }, options);
  assert.deepEqual(withQty.errors, []);

  const future = validateTowerProgressUpdate(
    { ...base, quantityM: 320, progressDate: '2026-09-01' },
    options,
  );
  assert.ok(future.errors.some((e) => /cannot be in the future/.test(e)));

  const blocked = validateTowerProgressUpdate(
    { ...base, toStatus: 'Blocked', quantityM: undefined },
    options,
  );
  assert.ok(blocked.errors.some((e) => /Record why/.test(e)));

  const blockedWithReason = validateTowerProgressUpdate(
    { ...base, toStatus: 'Blocked', reason: 'Crane unavailable' },
    options,
  );
  assert.deepEqual(blockedWithReason.errors, []);
});

test('a project can require a GPS fix on every update', () => {
  const result = validateTowerProgressUpdate(
    {
      activity: 'survey',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-08-02',
      remarks: '',
      reason: '',
      photoKinds: ['survey-location'],
    },
    {
      tower: makeTower('T-01', { survey: 'In Progress' }),
      settings: { evidenceEnforcement: 'block', requireGps: true },
      today: new Date('2026-08-24T00:00:00'),
    },
  );
  assert.ok(result.errors.some((e) => /needs a GPS fix/.test(e)));
});

test('missing photograph kinds are reported, and the client gate also needs verification', () => {
  assert.deepEqual(missingRequiredPhotoKinds('foundation', ['excavation']), [
    'reinforcement',
    'concreting',
    'foundation-complete',
  ]);
  assert.deepEqual(missingRequiredPhotoKinds('erection', ['erection-progress', 'tower-complete']), []);

  const complete = { presentPhotoKinds: ['erection-progress', 'tower-complete'] };
  assert.ok(hasCompleteEvidence('erection', complete));
  assert.equal(
    isEvidenceClientReady('erection', { ...complete, verificationState: 'Pending' }, {
      clientReportsRequireApprovedPhotos: true,
    }),
    false,
  );
  assert.ok(
    isEvidenceClientReady('erection', { ...complete, verificationState: 'Approved' }, {
      clientReportsRequireApprovedPhotos: true,
    }),
  );
  assert.ok(
    isEvidenceClientReady('erection', { ...complete, verificationState: 'Pending' }, {
      clientReportsRequireApprovedPhotos: false,
    }),
  );
});

/* ── Tower master ───────────────────────────────────────────────────────────────────────────── */

test('tower numbers sort numerically however they are labelled', () => {
  assert.equal(parseTowerSequence('T-37'), 37);
  assert.equal(parseTowerSequence('T037'), 37);
  assert.equal(parseTowerSequence('AP-37/A'), 37);
  assert.equal(parseTowerSequence('37'), 37);
  assert.equal(parseTowerSequence('no digits'), Number.MAX_SAFE_INTEGER);

  const sorted = ['T-9', 'T-100', 'T-37', 'T-37/A']
    .map((towerNo) => makeTower(towerNo))
    .sort(compareTowers)
    .map((tower) => tower.towerNo);
  assert.deepEqual(sorted, ['T-9', 'T-37', 'T-37/A', 'T-100']);
});

test('tower validation catches duplicates, unpaired coordinates and unit mix-ups', () => {
  const base = { towerNo: 'T-01' };
  assert.deepEqual(validateTowerDraft(base, []), []);

  assert.match(validateTowerDraft({ towerNo: '' }, [])[0].message, /required/);
  assert.match(validateTowerDraft({ towerNo: 't-01' }, ['T-01'])[0].message, /already exists/);
  assert.match(
    validateTowerDraft({ towerNo: 'T-02', latitude: 20.3 }, [])[0].message,
    /both latitude and longitude/,
  );
  assert.match(
    validateTowerDraft({ towerNo: 'T-02', latitude: 200, longitude: 85 }, [])[0].message,
    /between -90 and 90/,
  );
  assert.match(
    validateTowerDraft({ towerNo: 'T-02', spanToNextM: 9000 }, [])[0].message,
    /unit mix-up/,
  );
  assert.deepEqual(validateTowerDraft({ towerNo: 'T-02', latitude: 20.3, longitude: 85.4 }, []), []);
});

test('a stored tower document is read tolerantly', () => {
  const tower = readTower('abc', {
    towerNo: ' T-05 ',
    latitude: '20.3456',
    activities: { foundation: { status: 'Nonsense', photoCount: '4', presentPhotoKinds: ['excavation', 'junk'] } },
  });
  assert.equal(tower.towerNo, 'T-05');
  assert.equal(tower.sequence, 5);
  assert.equal(tower.latitude, 20.3456);
  assert.equal(tower.activities.foundation.status, 'Not Started', 'unknown status degrades safely');
  assert.equal(tower.activities.foundation.photoCount, 4);
  // A project's own photo slots have generated kinds, so any key is kept; only required kinds count.
  assert.deepEqual(tower.activities.foundation.presentPhotoKinds, ['excavation', 'junk']);
  assert.equal(tower.activities.opgw.status, 'Not Started', 'absent activities are filled in');
});

/* ── Project roll-up ────────────────────────────────────────────────────────────────────────── */

test('span activities are counted against spans, not towers', () => {
  // Three towers means two spans. All three carry a completed stringing state; the summary must not
  // report 3 of 2.
  const towers = ['T-01', 'T-02', 'T-03'].map((towerNo) =>
    makeTower(towerNo, { stringing: { status: 'Completed', quantityM: 300 } }),
  );
  const summary = calculateTowerProgressSummary(towers, SETTINGS);
  assert.equal(summary.totalTowers, 3);
  assert.equal(summary.totalSpans, 2);
  const stringing = summary.activities.find((a) => a.activity === 'stringing');
  assert.equal(stringing.total, 2);
  assert.equal(stringing.completed, 2, 'clamped to the number of spans');
  assert.equal(stringing.completionPct, 100);
  // Counted over the spans themselves (2026-12-15): the last tower carries no span, so its stray
  // state adds no metres.
  assert.equal(stringing.quantityM, 600);

  const survey = summary.activities.find((a) => a.activity === 'survey');
  assert.equal(survey.total, 3);
  assert.equal(survey.pending, 3);
});

test('the roll-up counts fully completed towers, blocked towers and evidence gaps', () => {
  const all = TOWER_ACTIVITIES.reduce((map, a) => ({ ...map, [a]: 'Completed' }), {});
  const towers = [
    makeTower('T-01', all),
    makeTower('T-02', { survey: 'Completed', row: 'Blocked' }),
    makeTower('T-03', { foundation: { status: 'Completed', presentPhotoKinds: ['excavation'] } }),
  ];
  const summary = calculateTowerProgressSummary(towers, SETTINGS);
  assert.equal(summary.fullyCompletedTowers, 1);
  assert.equal(summary.blockedTowers, 1);
  // All three: T-01 completed everything with no photographs at all, T-02's survey is complete with
  // none, and T-03's foundation carries only one of its four.
  assert.equal(summary.towersWithoutEvidence, 3);
  const foundation = summary.activities.find((a) => a.activity === 'foundation');
  assert.equal(foundation.missingEvidence, 2, 'T-01 and T-03; T-02 never started its foundation');
});

test('days in current status is measured from statusSince', () => {
  assert.equal(
    daysInCurrentStatus({ statusSince: '2026-08-16' }, new Date('2026-08-24T00:00:00')),
    8,
  );
  assert.equal(daysInCurrentStatus({}, new Date('2026-08-24T00:00:00')), undefined);
  assert.equal(
    daysInCurrentStatus({ statusSince: '2026-09-01' }, new Date('2026-08-24T00:00:00')),
    0,
    'a future date never reads as negative',
  );
});

/* ── Filters and status matrix ──────────────────────────────────────────────────────────────── */

test('tower ranges filter on the parsed number, not the label', () => {
  const towers = ['T-9', 'T-37', 'T-100'].map((towerNo) => makeTower(towerNo));
  const inRange = filterTowers(towers, { fromTowerNo: 'T-001', toTowerNo: 'T-050' });
  assert.deepEqual(inRange.map((t) => t.towerNo), ['T-9', 'T-37']);
});

test('filters narrow by section, contractor and "has status"', () => {
  const towers = [
    makeTower('T-01', { row: 'Blocked' }, { section: 'S1', contractor: 'ABC', location: 'Village A' }),
    makeTower('T-02', {}, { section: 'S2', contractor: 'XYZ', location: 'Village B' }),
  ];
  assert.equal(filterTowers(towers, { section: 'S1' }).length, 1);
  assert.equal(filterTowers(towers, { contractor: 'XYZ' }).length, 1);
  assert.equal(filterTowers(towers, { status: 'Blocked' }).length, 1);
  assert.equal(filterTowers(towers, { status: 'Blocked' }, 'foundation').length, 0);
  assert.equal(filterTowers(towers, { search: 'village b' }).length, 1);
});

test('the status matrix flags completions whose evidence is incomplete', () => {
  const rows = buildTowerStatusRows(
    [
      makeTower('T-01', {
        survey: { status: 'Completed', presentPhotoKinds: ['survey-location'] },
        foundation: { status: 'Completed', presentPhotoKinds: ['excavation'] },
      }),
    ],
    SETTINGS,
  );
  assert.equal(rows[0].evidenceGap, true);
  const survey = rows[0].cells.find((cell) => cell.activity === 'survey');
  assert.equal(survey.evidenceComplete, true);
  assert.equal(survey.token, '✓');
  const foundation = rows[0].cells.find((cell) => cell.activity === 'foundation');
  assert.equal(foundation.evidenceComplete, false);
});

/* ── Daily and period reports ───────────────────────────────────────────────────────────────── */

test('the daily report counts fresh completions only, never re-saves', () => {
  const updates = [
    makeUpdate({ id: 'a', towerNo: 'T-41', activity: 'foundation', progressDate: '2026-08-24' }),
    makeUpdate({ id: 'b', towerNo: 'T-42', activity: 'foundation', progressDate: '2026-08-24' }),
    // A correction to an already-complete activity: it moved nothing forward.
    makeUpdate({
      id: 'c', towerNo: 'T-41', activity: 'foundation', progressDate: '2026-08-24',
      fromStatus: 'Completed', toStatus: 'Approved',
    }),
    // Not a completion, and on a different day.
    makeUpdate({
      id: 'd', towerNo: 'T-43', activity: 'erection', progressDate: '2026-08-23',
      fromStatus: 'Not Started', toStatus: 'In Progress',
    }),
    makeUpdate({
      id: 'e', towerNo: 'T-51', activity: 'stringing', progressDate: '2026-08-24', quantityM: 2800,
    }),
  ];
  const report = buildDailyProgressReport(updates, '2026-08-24');
  const foundation = report.completions.find((line) => line.activity === 'foundation');
  assert.equal(foundation.count, 2);
  assert.deepEqual(foundation.towerNos, ['T-41', 'T-42']);
  const stringing = report.completions.find((line) => line.activity === 'stringing');
  assert.equal(stringing.quantityM, 2800);
  assert.equal(formatKm(stringing.quantityM), '2.80 KM');
  assert.equal(report.otherUpdates.length, 1, 'the Approved re-save is listed, not counted');
  assert.equal(report.totalUpdates, 4);
});

test('the period report derives opening from cumulative so it agrees with the dashboard', () => {
  // Six towers, four foundations complete; one of those four was completed inside the week.
  const towers = ['T-01', 'T-02', 'T-03', 'T-04', 'T-05', 'T-06'].map((towerNo, index) =>
    makeTower(towerNo, index < 4 ? { foundation: 'Completed' } : {}),
  );
  const updates = [
    makeUpdate({ id: 'x', towerId: 'id-T-04', towerNo: 'T-04', progressDate: '2026-08-19' }),
    // Outside the window.
    makeUpdate({ id: 'y', towerId: 'id-T-03', towerNo: 'T-03', progressDate: '2026-08-05' }),
  ];
  const report = buildPeriodProgressReport(
    towers,
    updates,
    { fromDate: '2026-08-17', toDate: '2026-08-23', label: 'Week 34' },
    SETTINGS,
  );
  const foundation = report.lines.find((line) => line.activity === 'foundation');
  assert.equal(foundation.total, 6);
  assert.equal(foundation.cumulative, 4);
  assert.equal(foundation.thisPeriod, 1);
  assert.equal(foundation.opening, 3);
  assert.equal(foundation.balance, 2);
  assert.deepEqual(foundation.towerNos, ['T-04']);
});

test('the period report collects the constraints raised in the window', () => {
  const towers = [makeTower('T-66')];
  const updates = [
    makeUpdate({
      id: 'b1', towerId: 'id-T-66', towerNo: 'T-66', activity: 'row',
      fromStatus: 'In Progress', toStatus: 'Blocked', reason: 'Landowner dispute',
      progressDate: '2026-08-18',
    }),
  ];
  const report = buildPeriodProgressReport(
    towers, updates,
    { fromDate: '2026-08-17', toDate: '2026-08-23', label: 'Week 34' },
    SETTINGS,
  );
  assert.equal(report.constraints.length, 1);
  assert.equal(report.constraints[0].reason, 'Landowner dispute');
});

/* ── Exception reports ──────────────────────────────────────────────────────────────────────── */

test('pending excludes work whose predecessor is not done', () => {
  const ready = makeTower('T-45', {
    survey: 'Completed', row: 'Completed', foundation: 'Completed',
    erection: { status: 'Not Started', statusSince: '2026-08-16', reason: '' },
  });
  const notReady = makeTower('T-46', { survey: 'Completed' }); // foundation blocked behind ROW
  const rows = buildPendingReport([ready, notReady], 'erection', new Date('2026-08-24T00:00:00'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].towerNo, 'T-45');
  assert.equal(rows[0].daysWaiting, 8);
  assert.match(rows[0].predecessorStatuses, /Foundation: ✓/);
});

test('survey has no predecessor so it is always considered ready', () => {
  const rows = buildPendingReport([makeTower('T-01')], 'survey');
  assert.equal(rows.length, 1);
});

test('delayed catches both past-plan and stalled activities', () => {
  const pastPlan = makeTower('T-01', {
    survey: { status: 'In Progress', plannedEndDate: '2026-08-01', statusSince: '2026-08-23' },
  });
  const stalled = makeTower('T-02', {
    survey: { status: 'In Progress', statusSince: '2026-08-10' },
  });
  const fine = makeTower('T-03', {
    survey: { status: 'In Progress', statusSince: '2026-08-23' },
  });
  const rows = buildDelayedReport(
    [pastPlan, stalled, fine],
    { ...SETTINGS, delayThresholdDays: 7 },
    new Date('2026-08-24T00:00:00'),
  );
  const towerNos = rows.map((row) => row.towerNo);
  assert.ok(towerNos.includes('T-01'));
  assert.ok(towerNos.includes('T-02'));
  assert.equal(towerNos.includes('T-03'), false);
});

test('the no-evidence report separates missing photographs from unverified ones', () => {
  const towers = [
    makeTower('T-22', {
      foundation: { status: 'Completed', completedDate: '2026-08-10', presentPhotoKinds: ['excavation'], photoCount: 1 },
    }),
    makeTower('T-38', {
      erection: {
        status: 'Completed', completedDate: '2026-08-20', photoCount: 2,
        presentPhotoKinds: ['erection-progress', 'tower-complete'],
        verificationState: 'Pending',
      },
    }),
    makeTower('T-40', {
      survey: {
        status: 'Completed', presentPhotoKinds: ['survey-location'], photoCount: 1,
        verificationState: 'Approved',
      },
    }),
  ];
  // Verification was dropped (2026-12-04): a full evidence set still marked Pending is no gap.
  const rows = buildMissingEvidenceReport(towers, SETTINGS);
  assert.deepEqual(rows.map((row) => row.towerNo), ['T-22'], 'only the missing photographs are a gap');
  const missing = rows.find((row) => row.towerNo === 'T-22');
  assert.equal(missing.missingCount, 3);
  assert.match(missing.missing, /Reinforcement/);

  // The report still reads the old rule when it is handed one.
  const strict = buildMissingEvidenceReport(towers, { ...SETTINGS, clientReportsRequireApprovedPhotos: true });
  assert.equal(strict.length, 2, 'T-40 is fully evidenced and verified');
  const unverified = strict.find((row) => row.towerNo === 'T-38');
  assert.equal(unverified.awaitingVerification, true);
  assert.equal(unverified.missing, 'Awaiting verification');
  assert.equal(strict[0].towerNo, 'T-22', 'the worst gap sorts first');
});

test('completed towers require all six activities and report construction time', () => {
  const all = TOWER_ACTIVITIES.reduce(
    (map, a) => ({ ...map, [a]: { status: 'Completed', completedDate: '2026-08-20' } }),
    {},
  );
  const done = makeTower('T-37', { ...all, survey: { status: 'Completed', completedDate: '2026-08-02' } });
  const nearly = makeTower('T-38', { ...all, opgw: 'In Progress' });
  const rows = buildCompletedTowerReport([done, nearly]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].towerNo, 'T-37');
  assert.equal(rows[0].surveyDate, '2026-08-02');
  assert.equal(rows[0].finalDate, '2026-08-20');
  assert.equal(rows[0].constructionDays, 18);
});

/* ── Photograph selection and recompute ─────────────────────────────────────────────────────── */

test('a marked report photo wins, then the newest verified, then the newest', () => {
  const approvedOld = makeUpdate({
    id: 'old', progressDate: '2026-08-01', photos: [photo('p1', 'excavation')],
    verificationState: 'Approved',
  });
  const pendingNew = makeUpdate({
    id: 'new', progressDate: '2026-08-10', photos: [photo('p2', 'concreting')],
    verificationState: 'Pending',
  });

  // A verified photograph beats a newer unverified one — it is better evidence.
  assert.equal(
    selectReportPhoto([approvedOld, pendingNew], 'id-T-01', 'foundation').photo.id,
    'p1',
  );

  // Among verified photographs, the newest wins.
  const approvedNew = { ...pendingNew, verificationState: 'Approved' };
  assert.equal(
    selectReportPhoto([approvedOld, approvedNew], 'id-T-01', 'foundation').photo.id,
    'p2',
  );

  // With nothing verified, the newest is used.
  const pendingOld = { ...approvedOld, verificationState: 'Pending' };
  assert.equal(
    selectReportPhoto([pendingOld, pendingNew], 'id-T-01', 'foundation').photo.id,
    'p2',
  );

  // A client-facing report skips unverified photographs entirely.
  assert.equal(
    selectReportPhoto([pendingOld, pendingNew], 'id-T-01', 'foundation', { requireApproved: true }),
    undefined,
  );

  // An explicitly marked report photograph outranks both rules.
  const marked = [
    approvedOld,
    pendingNew,
    makeUpdate({
      id: 'mark', progressDate: '2026-08-05',
      photos: [photo('p3', 'reinforcement', { isReportPhoto: true })],
    }),
  ];
  assert.equal(selectReportPhoto(marked, 'id-T-01', 'foundation').photo.id, 'p3');
});

test('a rejected update is never chosen as evidence', () => {
  const updates = [
    makeUpdate({ id: 'ok', progressDate: '2026-08-01', photos: [photo('p1', 'excavation')], verificationState: 'Approved' }),
    makeUpdate({ id: 'bad', progressDate: '2026-08-10', photos: [photo('p2', 'concreting')], verificationState: 'Rejected' }),
  ];
  assert.equal(selectReportPhoto(updates, 'id-T-01', 'foundation').photo.id, 'p1');
});

test('recompute derives state from history and excludes rejected photographs', () => {
  const previous = { status: 'Not Started', photoCount: 0, approvedPhotoCount: 0, presentPhotoKinds: [], plannedEndDate: '2026-08-15' };
  const history = [
    makeUpdate({ id: '1', fromStatus: 'Not Started', toStatus: 'In Progress', progressDate: '2026-08-05', photos: [photo('a', 'excavation')] }),
    makeUpdate({ id: '2', fromStatus: 'In Progress', toStatus: 'Completed', progressDate: '2026-08-10', photos: [photo('b', 'reinforcement'), photo('c', 'concreting')] }),
    makeUpdate({ id: '3', fromStatus: 'Completed', toStatus: 'Completed', progressDate: '2026-08-11', photos: [photo('d', 'foundation-complete')], verificationState: 'Rejected' }),
  ];
  const state = recomputeActivityState('foundation', history, previous);
  assert.equal(state.status, 'Completed');
  assert.equal(state.startedDate, '2026-08-05');
  assert.equal(state.completedDate, '2026-08-11');
  assert.equal(state.photoCount, 3, 'the rejected photograph is not evidence');
  assert.deepEqual(state.presentPhotoKinds, ['excavation', 'reinforcement', 'concreting']);
  assert.equal(
    hasCompleteEvidence('foundation', state),
    false,
    'rejecting the completion photo puts the activity back in the No Evidence report',
  );
  assert.equal(state.plannedEndDate, '2026-08-15', 'planned dates survive a recompute');
  assert.equal(state.statusSince, '2026-08-10', 'measured from the last real status change');
});

test('recompute clears counters when every update is gone', () => {
  const previous = { status: 'Completed', photoCount: 4, approvedPhotoCount: 4, presentPhotoKinds: ['excavation'], reportPhotoUrl: 'x' };
  const state = recomputeActivityState('foundation', [], previous);
  assert.equal(state.photoCount, 0);
  assert.deepEqual(state.presentPhotoKinds, []);
  assert.equal(state.reportPhotoUrl, undefined);
});

test('before/after needs both ends, and reports the elapsed days', () => {
  const tower = makeTower('T-37', {
    survey: { status: 'Completed', completedDate: '2026-08-02' },
    erection: { status: 'Completed', completedDate: '2026-08-20' },
  });
  const updates = [
    makeUpdate({ id: 's', towerId: 'id-T-37', towerNo: 'T-37', activity: 'survey', progressDate: '2026-08-02', photos: [photo('s1', 'survey-location')] }),
    makeUpdate({ id: 'e', towerId: 'id-T-37', towerNo: 'T-37', activity: 'erection', progressDate: '2026-08-20', photos: [photo('e1', 'tower-complete')] }),
  ];
  const rows = buildBeforeAfterRows([tower], updates, SETTINGS);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].constructionDays, 18);

  const onlySurvey = buildBeforeAfterRows([tower], [updates[0]], SETTINGS);
  assert.equal(onlySurvey.length, 0, 'a half-empty before/after is a mistake, not progress');
});

/* ── Map projection ─────────────────────────────────────────────────────────────────────────── */

test('route status ranks delayed above in-progress and completed above both', () => {
  const all = TOWER_ACTIVITIES.reduce((map, a) => ({ ...map, [a]: 'Completed' }), {});
  const today = new Date('2026-08-24T00:00:00');
  assert.equal(routeStatusOf(makeTower('T-01', all), SETTINGS, today), 'completed');
  assert.equal(routeStatusOf(makeTower('T-02'), SETTINGS, today), 'not-started');
  assert.equal(
    routeStatusOf(makeTower('T-03', { survey: 'In Progress' }), SETTINGS, today),
    'in-progress',
  );
  assert.equal(
    routeStatusOf(makeTower('T-04', { survey: 'Completed', row: 'Blocked' }), SETTINGS, today),
    'delayed',
  );
  assert.equal(
    routeStatusOf(
      makeTower('T-05', { survey: { status: 'In Progress', statusSince: '2026-08-01' } }),
      SETTINGS,
      today,
    ),
    'delayed',
    'stalled beyond the threshold',
  );
});

test('the map projects coordinates inside the viewBox with north at the top', () => {
  const towers = [
    makeTower('T-01', {}, { latitude: 20.0, longitude: 85.0 }),
    makeTower('T-02', {}, { latitude: 20.5, longitude: 85.5 }),
    makeTower('T-03', {}, { latitude: 21.0, longitude: 86.0 }),
    makeTower('T-04'), // no coordinates
  ];
  const map = buildTowerRouteMap(towers, SETTINGS, { width: 1000, height: 600, padding: 40 });
  assert.equal(map.points.length, 3);
  assert.deepEqual(map.towersWithoutCoordinates, ['T-04']);
  map.points.forEach((point) => {
    assert.ok(point.x >= 0 && point.x <= 1000, 'x inside the box');
    assert.ok(point.y >= 0 && point.y <= 600, 'y inside the box');
  });
  const north = map.points.find((p) => p.towerNo === 'T-03');
  const south = map.points.find((p) => p.towerNo === 'T-01');
  assert.ok(north.y < south.y, 'higher latitude renders higher on the page');
  assert.ok(map.routeKm > 0);
  assert.equal(map.counts['not-started'], 4, 'unplotted towers still count in the legend');
});

test('the map survives a single tower and a perfectly straight line', () => {
  const single = buildTowerRouteMap([makeTower('T-01', {}, { latitude: 20, longitude: 85 })], SETTINGS);
  assert.equal(single.points.length, 1);
  assert.ok(Number.isFinite(single.points[0].x) && Number.isFinite(single.points[0].y));

  const straight = buildTowerRouteMap(
    [
      makeTower('T-01', {}, { latitude: 20.0, longitude: 85.0 }),
      makeTower('T-02', {}, { latitude: 20.5, longitude: 85.0 }),
    ],
    SETTINGS,
  );
  straight.points.forEach((point) => {
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
  });
});

test('haversine distance is right to within a kilometre', () => {
  // One degree of latitude is ~111 km.
  const km = haversineKm({ latitude: 20, longitude: 85 }, { latitude: 21, longitude: 85 });
  assert.ok(Math.abs(km - 111.2) < 1, `expected ~111.2 km, got ${km}`);
});

/* ── Import ─────────────────────────────────────────────────────────────────────────────────── */

test('import matches headings by alias regardless of column order', () => {
  const rows = [
    ['Contractor', 'Loc No', 'Structure Type', 'Village', 'Lat', 'Long', 'Span'],
    ['ABC', 'T-001', 'DA+3', 'Village ABC', '20.3456', '85.4567', '320'],
  ];
  const result = parseTowerImportRows(rows, []);
  assert.deepEqual(result.issues, []);
  assert.equal(result.towers.length, 1);
  assert.deepEqual(result.towers[0], {
    towerNo: 'T-001',
    towerType: 'DA+3',
    section: undefined,
    location: 'Village ABC',
    latitude: 20.3456,
    longitude: 85.4567,
    contractor: 'ABC',
    spanToNextM: 320,
  });
  assert.equal(result.columnMap.towerNo, 'Loc No');
});

test('import skips towers already in the project rather than overwriting their progress', () => {
  const rows = [
    ['Tower No'],
    ['T-001'],
    ['t-001'],
    ['T-002'],
  ];
  const result = parseTowerImportRows(rows, ['T-001']);
  assert.equal(result.towers.length, 1);
  assert.equal(result.towers[0].towerNo, 'T-002');
  assert.equal(result.duplicates.length, 1);
  assert.match(result.duplicates[0].message, /not overwritten|not be overwritten|not overwritten|progress/);
  // Named again within the file, a tower is where the line goes on from (2026-12-15), not an error.
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.continues.map((entry) => entry.row), [3]);
  assert.deepEqual(result.links, [{ from: 't-001', to: 'T-002' }]);
});

test('import rejects a bad row rather than importing it with the field dropped', () => {
  const rows = [
    ['Tower No', 'Latitude', 'Longitude'],
    ['T-001', 'twenty', '85.4'],
    ['T-002', '20.3', '85.4'],
    ['', '20.3', '85.4'],
  ];
  const result = parseTowerImportRows(rows, []);
  assert.equal(result.towers.length, 1);
  assert.equal(result.towers[0].towerNo, 'T-002');
  assert.equal(result.issues.length, 2);
  assert.match(result.issues[0].message, /not a coordinate/);
  assert.equal(result.issues[0].row, 2, 'row numbers match the user\'s sheet');
  assert.match(result.issues[1].message, /blank/);
});

test('import reads hemisphere suffixes and refuses a sheet with no tower column', () => {
  const withHemisphere = parseTowerImportRows(
    [['Tower No', 'Lat', 'Long'], ['T-001', '20.3456 N', '85.4567 W']],
    [],
  );
  assert.equal(withHemisphere.towers[0].latitude, 20.3456);
  assert.equal(withHemisphere.towers[0].longitude, -85.4567);

  const noColumn = parseTowerImportRows([['Village', 'Type'], ['A', 'B']], []);
  assert.equal(noColumn.towers.length, 0);
  assert.match(noColumn.issues[0].message, /needs a "Tower No" column/);
});

test('import reports the headings it ignored and keeps the file’s order', () => {
  const result = parseTowerImportRows(
    [
      ['Tower No', 'Remarks', 'Weight'],
      ['T-010'],
      ['T-002'],
    ],
    [],
  );
  // The file's order, not the numbers' (the user, 2026-12-14: "it should be as i upload").
  assert.deepEqual(result.towers.map((t) => t.towerNo), ['T-010', 'T-002']);
  assert.deepEqual(result.unmappedHeadings, ['Remarks', 'Weight']);
});

test('delimited parsing honours quoted fields containing the delimiter', () => {
  const rows = parseDelimitedText('Tower No,Location\nT-001,"Village ABC, Dist XYZ"\n');
  assert.deepEqual(rows, [
    ['Tower No', 'Location'],
    ['T-001', 'Village ABC, Dist XYZ'],
  ]);
  assert.deepEqual(parseDelimitedText('a,"say ""hi"""')[0], ['a', 'say "hi"']);
  assert.equal(detectDelimiter('a\tb\tc'), '\t');
  assert.equal(detectDelimiter('a;b;c'), ';');
  assert.equal(detectDelimiter('single'), ',');
});

/* ── Settings ───────────────────────────────────────────────────────────────────────────────── */

test('stored settings are read tolerantly and fall back to defaults', () => {
  const resolved = resolveTowerProgressSettings({
    evidenceEnforcement: 'nonsense',
    delayThresholdDays: '10',
    activityWeights: { survey: 20, opgw: 'bad' },
    watermarkOrganisation: '  ',
  });
  assert.equal(resolved.evidenceEnforcement, 'block');
  assert.equal(resolved.delayThresholdDays, 10);
  assert.equal('activityWeights' in resolved, false, 'a stored weights map is no longer read');
  assert.equal(resolved.watermarkOrganisation, DEFAULT_TOWER_PROGRESS_SETTINGS.watermarkOrganisation);
  assert.equal(resolved.requireVerification, false, 'verification was dropped (2026-12-04)');
});

test('a project that once switched verification on is not held to it any more', () => {
  const resolved = resolveTowerProgressSettings({
    requireVerification: true,
    clientReportsRequireApprovedPhotos: true,
  });
  assert.equal(resolved.requireVerification, false);
  assert.equal(resolved.clientReportsRequireApprovedPhotos, false);
});

test('stored structure state is ignored when a tower is read', () => {
  const tower = readTower('t1', {
    towerNo: 'T-01',
    activities: { structure: { status: 'Completed' }, erection: { status: 'In Progress' } },
  });
  assert.equal('structure' in tower.activities, false);
  assert.equal(tower.activities.erection.status, 'In Progress');
});

test('settings validation checks the plain settings', () => {
  assert.deepEqual(validateTowerProgressSettings(SETTINGS), []);

  const noWatermark = validateTowerProgressSettings({ ...SETTINGS, watermarkOrganisation: ' ' });
  assert.ok(noWatermark.some((issue) => /organisation name/.test(issue.message)));
});

/* ── Formatting and date helpers ────────────────────────────────────────────────────────────── */

test('dates and lengths render the way progress reports quote them', () => {
  assert.equal(formatTowerDate('2026-08-10'), '10-Aug-2026');
  assert.equal(formatTowerDate(''), '—');
  assert.equal(formatTowerDate('not a date'), 'not a date');
  assert.equal(formatKm(2800), '2.80 KM');
});

test('weeks run Monday to Sunday and week numbers match ISO', () => {
  assert.equal(weekStartKey(new Date('2026-08-24T00:00:00')), '2026-08-24', 'a Monday');
  assert.equal(weekStartKey(new Date('2026-08-23T00:00:00')), '2026-08-17', 'Sunday belongs to the week before');
  assert.equal(addDaysToKey('2026-08-24', 6), '2026-08-30');
  assert.equal(addDaysToKey('2026-08-31', -1), '2026-08-30', 'crosses a month boundary');
  assert.equal(isoWeekNumber(new Date('2026-08-24T00:00:00')), 35);
  assert.equal(isoWeekNumber(new Date('2026-01-01T00:00:00')), 1);
});

/* ── Report registry ────────────────────────────────────────────────────────────────────────── */

test('activity route segments round-trip and match the report ids', () => {
  TOWER_ACTIVITIES.forEach((activity) => {
    const segment = ACTIVITY_ROUTE_SEGMENTS[activity];
    assert.ok(segment, `${activity} has no route segment`);
    assert.equal(activityFromRouteSegment(segment), activity);
    // The activity-wise report shares the segment, so `/activity/foundation` and
    // `/reports/foundation` cannot drift apart.
    assert.ok(towerReportById(segment), `no report at /reports/${segment}`);
  });
  // The retired structure screen's old address lands on erection, which absorbed it.
  assert.equal(activityFromRouteSegment('tower-structure'), 'erection');
  assert.equal(activityFromRouteSegment('structure'), undefined);
  assert.equal(activityFromRouteSegment('nonsense'), undefined);
});

test('the report registry has unique ids and every report a renderer', () => {
  const TOWER_REPORTS = towerReports();
  const ids = TOWER_REPORTS.map((report) => report.id);
  assert.equal(new Set(ids).size, ids.length, 'report ids double as routes and must be unique');
  TOWER_REPORTS.forEach((report) => {
    assert.ok(report.title && report.description && report.kind, `${report.id} is incomplete`);
    assert.equal(towerReportById(report.id)?.id, report.id);
  });
  // The routes the specification names must all resolve.
  [
    'tower-status', 'photo-progress', 'daily-progress', 'weekly-progress', 'monthly-progress',
    'foundation', 'erection', 'stringing', 'opgw', 'pending', 'delayed', 'missing-evidence',
    'survey', 'row', 'latest-photos', 'before-after', 'photo-timeline', 'map',
    'completed-towers', 'row-blocked', 'project-summary',
  ].forEach((id) => {
    assert.ok(towerReportById(id), `report route ${id} is missing`);
  });
  assert.equal(towerReportById('not-a-report'), undefined);
  assert.equal(towerReportById('tower-structure')?.id, 'erection', 'old structure links still open');
  assert.equal(towerReportById('structure-pending')?.id, 'erection-pending');
});

/* ── Per-project configuration ──────────────────────────────────────────────────────────────── */

test('a project can add, rename, reorder and switch off activities', (t) => {
  t.after(() => applyTowerActivityConfig(defaultTowerActivityConfig()));
  const config = defaultTowerActivityConfig();
  const opgw = config.find((activity) => activity.key === 'opgw');
  opgw.enabled = false;
  const foundation = config.find((activity) => activity.key === 'foundation');
  foundation.label = 'Foundation & Stub';
  const pile = {
    key: 'c-piling-ab12',
    label: 'Piling',
    shortLabel: 'Piling',
    measure: 'tower',
    enabled: true,
    accent: 'teal',
    photoSlots: [{ kind: 'p-pile-cap-x1y2', label: 'Pile cap', required: true }],
    fields: [
      { id: 'f-pile-depth-aa11', label: 'Pile depth', type: 'number', options: [], unit: 'm', required: true, enabled: true, showInRegister: true },
    ],
  };
  config.splice(2, 0, pile);
  applyTowerActivityConfig(config);

  assert.deepEqual(TOWER_ACTIVITIES, ['survey', 'row', 'c-piling-ab12', 'foundation', 'erection', 'stringing']);
  assert.equal(TOWER_ACTIVITY_LIST.length, 6);
  assert.equal(TOWER_ACTIVITY_DEFINITIONS.foundation.label, 'Foundation & Stub');
  assert.equal(TOWER_ACTIVITY_DEFINITIONS.foundation.prerequisite, 'c-piling-ab12', 'prerequisite follows the order');
  assert.equal(TOWER_ACTIVITY_DEFINITIONS['c-piling-ab12'].prerequisite, 'row');
  assert.equal(TOWER_ACTIVITY_DEFINITIONS.opgw.enabled, false, 'a switched-off activity keeps its name for history');
  assert.equal(photoKindLabel('p-pile-cap-x1y2'), 'Pile cap');
  assert.equal(activityFromRouteSegment('c-piling-ab12'), 'c-piling-ab12');
  assert.equal(activityFromRouteSegment('opgw'), undefined, 'a switched-off activity has no screen');

  const ids = towerReports().map((report) => report.id);
  assert.ok(ids.includes('c-piling-ab12'), 'the new activity gets its report');
  assert.ok(ids.includes('foundation-pending'));
  assert.equal(ids.includes('opgw'), false);

  const tower = readTower('t1', { towerNo: 'T-01', activities: { survey: { status: 'Completed' } } });
  assert.equal(tower.activities['c-piling-ab12'].status, 'Not Started', 'an added activity starts empty on old towers');
  assert.equal('opgw' in tower.activities, false);

  const missingDepth = validateTowerProgressUpdate(
    {
      activity: 'c-piling-ab12', fromStatus: 'Not Started', toStatus: 'In Progress',
      progressDate: '2026-11-30', remarks: '', reason: '', photoKinds: [], customFields: {},
    },
    { tower, settings: SETTINGS, today: new Date('2026-12-01T00:00:00') },
  );
  assert.ok(missingDepth.errors.some((error) => /Pile depth is required/.test(error)));
});

test('stored activity lists are read tolerantly', () => {
  const resolved = resolveTowerProgressSettings({
    activities: [
      { key: 'survey', label: 'Route survey', enabled: true },
      { key: 'survey', label: 'Duplicate' },
      { key: 'structure', label: 'Retired' },
      { key: 'Bad Key!', label: 'Rejected' },
      { key: 'c-testing-zz99', label: 'Testing', measure: 'span', accent: 'nonsense' },
    ],
  });
  assert.deepEqual(resolved.activities.map((activity) => activity.key), ['survey', 'c-testing-zz99']);
  assert.equal(resolved.activities[0].label, 'Route survey');
  assert.equal(resolved.activities[0].photoSlots[0].kind, 'survey-location', 'built-in slots fill in');
  assert.equal(resolved.activities[1].measure, 'span');
  assert.equal(resolved.activities[1].accent, 'orange');
  assert.deepEqual(validateTowerProgressSettings(resolved), []);

  const allOff = resolveTowerProgressSettings({ activities: [{ key: 'survey', enabled: false }] });
  assert.equal(allOff.activities.length, 6, 'a list with nothing switched on falls back to the standard six');
});

test('settings validation checks activities and custom fields', () => {
  const settings = resolveTowerProgressSettings(undefined);
  settings.activities[1].label = 'Survey';
  settings.towerFields = [
    { id: 'f-a-0001', label: 'Village', type: 'text', options: [], required: false, enabled: true, showInRegister: false },
    { id: 'f-b-0002', label: 'village', type: 'select', options: [], required: false, enabled: true, showInRegister: false },
  ];
  const messages = validateTowerProgressSettings(settings).map((issue) => issue.message).join(' | ');
  assert.match(messages, /Two activities are called/);
  assert.match(messages, /two fields called/);
  assert.match(messages, /drop-down with no choices/);
});

test('custom field values parse, validate, format and survive being switched off', () => {
  const depth = { id: 'f-depth-0001', label: 'Depth', type: 'number', options: [], unit: 'm', required: true, enabled: true, showInRegister: false };
  const soil = { id: 'f-soil-0002', label: 'Soil', type: 'select', options: ['Normal', 'Rock'], required: false, enabled: true, showInRegister: false };
  const cast = { id: 'f-cast-0003', label: 'Cast on', type: 'date', options: [], required: false, enabled: true, showInRegister: false };
  const tested = { id: 'f-test-0004', label: 'Tested', type: 'checkbox', options: [], required: false, enabled: true, showInRegister: false };
  const old = { id: 'f-old-0005', label: 'Old', type: 'text', options: [], required: false, enabled: false, showInRegister: false };

  assert.equal(parseCustomFieldInput(depth, '1,250.5'), 1250.5);
  assert.deepEqual(parseCustomFieldInput(depth, 'deep'), { error: 'Depth must be a number.' });
  assert.equal(parseCustomFieldInput(soil, 'rock'), 'Rock');
  assert.equal(parseCustomFieldInput(cast, '10-08-2026'), '2026-08-10');
  assert.equal(parseCustomFieldInput(cast, '10-Aug-2026'), '2026-08-10');
  assert.equal(parseCustomFieldInput(tested, 'yes'), true);
  assert.equal(parseFlexibleDateKey('31-02-2026'), undefined, 'no 31st of February');

  const issues = validateCustomFieldValues([depth, soil], { [soil.id]: 'Clay' });
  assert.deepEqual(issues.map((issue) => issue.fieldId), [depth.id, soil.id]);

  const cleaned = cleanCustomFieldValues(
    [depth, soil, cast, tested, old],
    { [depth.id]: '3.5', [soil.id]: '', [cast.id]: '2026-08-10', [tested.id]: false },
    { [old.id]: 'kept', [soil.id]: 'Normal' },
  );
  assert.deepEqual(cleaned, { [old.id]: 'kept', [depth.id]: 3.5, [cast.id]: '2026-08-10', [tested.id]: false });
  assert.equal(formatCustomFieldValue(depth, 3.5), '3.5 m');
  assert.equal(formatCustomFieldValue(tested, false), 'No');
  assert.equal(formatCustomFieldValue(cast, '2026-08-10'), '10-Aug-2026');
});

test('field control relabels and requires fields, but never unlocks a locked one', () => {
  const control = {
    tower: { towerNo: { label: 'Location No', required: false, visible: false }, contractor: { required: true }, section: { visible: false, required: true } },
    update: { remarks: { required: true, label: 'Site note' } },
  };
  assert.deepEqual(towerFieldSetting(control, 'tower', 'towerNo'), { visible: true, required: true, label: 'Location No' });
  assert.equal(towerFieldSetting(control, 'tower', 'contractor').required, true);
  assert.equal(towerFieldSetting(control, 'tower', 'section').required, false, 'a hidden field cannot be required');

  const errors = validateTowerDraft({ towerNo: 'T-09' }, [], { fieldControl: control, towerFields: [] });
  assert.deepEqual(errors.map((error) => error.field), ['contractor']);

  const tower = makeTower('T-09');
  const result = validateTowerProgressUpdate(
    { activity: 'survey', fromStatus: 'Not Started', toStatus: 'In Progress', progressDate: '2026-11-30', remarks: ' ', reason: '', photoKinds: [] },
    { tower, settings: { ...SETTINGS, fieldControl: control }, today: new Date('2026-12-01T00:00:00') },
  );
  assert.ok(result.errors.includes('Site note is required.'));
});

test('recompute carries the latest value of each progress field', () => {
  const updates = [
    makeUpdate({ id: 'a', activity: 'erection', progressDate: '2026-08-01', toStatus: 'In Progress', customFields: { 'f-x': 1, 'f-y': 'first' } }),
    makeUpdate({ id: 'b', activity: 'erection', progressDate: '2026-08-05', toStatus: 'Completed', customFields: { 'f-x': 2 } }),
  ];
  const state = recomputeActivityState('erection', updates, makeTower('T-37').activities.erection);
  assert.deepEqual(state.customFields, { 'f-x': 2, 'f-y': 'first' });
});

test('new configuration keys are prefixed, slugged and unique', () => {
  const key = makeTowerConfigKey('c', 'Stub Setting / Template', ['c-stub-setting-template-aaaa']);
  assert.match(key, /^c-stub-setting-template-[a-z0-9]+$/);
  assert.notEqual(key, 'c-stub-setting-template-aaaa');
});

/* ── Import: the project's own tower fields ─────────────────────────────────────────────────── */

test('import reads a project\'s own tower fields by name, typed, ahead of a built-in alias', () => {
  const village = { id: 'f-village-0001', label: 'Village', type: 'text', options: [], required: false, enabled: true, showInRegister: false };
  const soil = { id: 'f-soil-0002', label: 'Soil Type', type: 'select', options: ['Normal', 'Rock'], required: true, enabled: true, showInRegister: false };
  const chainage = { id: 'f-chainage-0003', label: 'Chainage (km)', type: 'number', options: [], required: false, enabled: true, showInRegister: false };
  const off = { id: 'f-off-0004', label: 'Old Field', type: 'text', options: [], required: false, enabled: false, showInRegister: false };
  const config = {
    towerFields: [village, soil, chainage, off],
    fieldControl: { tower: { contractor: { label: 'Agency Name', required: true } }, update: {} },
  };
  const result = parseTowerImportRows(
    [
      ['Tower No', 'Village', 'Soil type', 'Chainage (km)', 'Agency Name', 'Old Field'],
      ['T-001', 'Village ABC', 'rock', '12.5', 'ABC Infra', 'ignored'],
      ['T-002', 'Village XYZ', 'Clay', '13', 'ABC Infra', ''],
      ['T-003', 'Village PQR', 'Normal', 'thirteen', 'ABC Infra', ''],
      ['T-004', 'Village LMN', '', '14', 'ABC Infra', ''],
      ['T-005', 'Village JKL', 'Normal', '15', '', ''],
    ],
    [],
    config,
  );
  assert.deepEqual(result.customColumnMap, {
    [village.id]: 'Village',
    [soil.id]: 'Soil type',
    [chainage.id]: 'Chainage (km)',
  });
  assert.equal(result.columnMap.location, undefined, 'the project field takes the Village column');
  assert.equal(result.columnMap.contractor, 'Agency Name', 'a relabelled built-in answers to its new name');
  assert.deepEqual(result.unmappedHeadings, ['Old Field'], 'a switched-off field is not read');
  assert.equal(result.towers.length, 1);
  assert.deepEqual(result.towers[0].customFields, {
    [village.id]: 'Village ABC',
    [soil.id]: 'Rock',
    [chainage.id]: 12.5,
  });
  assert.equal(result.towers[0].contractor, 'ABC Infra');
  const messages = result.issues.map((issue) => `${issue.towerNo}: ${issue.message}`);
  assert.deepEqual(messages, [
    'T-002: Soil Type must be one of: Normal, Rock.',
    'T-003: Chainage (km) must be a number.',
    'T-004: Soil Type is required.',
    'T-005: Agency Name is required.',
  ]);

  // Without the project's configuration the importer behaves as it always did.
  const plain = parseTowerImportRows([['Tower No', 'Village'], ['T-001', 'Village ABC']]);
  assert.equal(plain.towers[0].location, 'Village ABC');
  assert.equal(plain.towers[0].customFields, undefined);
});

/* ── Per-activity progress form ─────────────────────────────────────────────────────────────── */

test('an activity\'s form parts follow the project until it chooses its own', () => {
  const project = { evidenceEnforcement: 'block', requireGps: false, fieldControl: { tower: {}, update: {} } };
  assert.equal(projectFormUse('gps', project), 'optional');
  assert.equal(projectFormUse('photos', project), 'required');
  assert.equal(projectFormUse('remarks', project), 'optional');
  assert.equal(
    projectFormUse('remarks', { ...project, fieldControl: { tower: {}, update: { remarks: { visible: false } } } }),
    'hidden',
  );
  assert.equal(activityFormUse({ form: {} }, 'gps', { ...project, requireGps: true }), 'required');
  assert.equal(activityFormUse({ form: { gps: 'hidden' } }, 'gps', { ...project, requireGps: true }), 'hidden');

  const stored = resolveTowerProgressSettings({
    activities: [{ key: 'survey', form: { gps: 'required', photos: 'nonsense', remarks: 'hidden', junk: 'required' } }],
  });
  assert.deepEqual(stored.activities[0].form, { gps: 'required', remarks: 'hidden' });
});

test('the progress form enforces each activity\'s own GPS, remarks and photograph choices', () => {
  const config = defaultTowerActivityConfig().map((activity) => {
    if (activity.key === 'foundation') {
      return { ...activity, form: { photos: 'optional', gps: 'required', remarks: 'required' } };
    }
    if (activity.key === 'erection') return { ...activity, form: { photos: 'required' } };
    return activity;
  });
  applyTowerActivityConfig(config);
  try {
    assert.deepEqual(TOWER_ACTIVITY_DEFINITIONS.foundation.requiredPhotoKinds, [], 'optional photographs require nothing');
    assert.ok(TOWER_ACTIVITY_DEFINITIONS.erection.requiredPhotoKinds.length > 0);

    const warnProject = { evidenceEnforcement: 'warn', requireGps: false };
    const base = {
      fromStatus: 'In Progress', toStatus: 'Completed', progressDate: '2026-12-01',
      reason: '', remarks: '', photoKinds: [], customFields: {},
    };
    const tower = makeTower('T-01', {
      survey: 'Completed', row: 'Completed', foundation: 'In Progress', erection: 'In Progress',
    });
    const today = new Date('2026-12-02T00:00:00');

    const foundation = validateTowerProgressUpdate(
      { ...base, activity: 'foundation' },
      { tower, settings: warnProject, today },
    );
    assert.ok(foundation.errors.some((error) => /needs a GPS fix/.test(error)));
    assert.ok(foundation.errors.some((error) => /Remarks is required/.test(error)));
    assert.equal(foundation.evidenceShortfall, false, 'no photographs needed, none flagged');

    // Erection requires its photographs even though the project only warns.
    const erection = validateTowerProgressUpdate(
      { ...base, activity: 'erection' },
      { tower, settings: warnProject, today },
    );
    assert.ok(erection.errors.some((error) => /cannot be completed without photographic evidence/.test(error)));
  } finally {
    applyTowerActivityConfig(defaultTowerActivityConfig());
  }
});
