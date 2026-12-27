import test from 'node:test';
import assert from 'node:assert/strict';

import { AGENT_POLICY_KEYS, DEFAULT_AGENT_POLICY, sanitizePolicySettings } from '../src/lib/windows-agent-policy.ts';
import {
  checkDraft,
  doubledScopes,
  draftOf,
  fieldKind,
  humanSeconds,
  limitsOf,
  policyFor,
  settingsSet,
  unitOf,
  valueText,
} from '../src/lib/windows-agent-policy-check.ts';

test('a number outside the sanitiser’s limits is refused with those limits, never clamped', () => {
  assert.deepEqual(limitsOf('heartbeatIntervalSeconds'), { min: 30, max: 900 });
  const { problems, settings } = checkDraft({ heartbeatIntervalSeconds: '5' });
  assert.equal(problems.heartbeatIntervalSeconds, 'Enter 30 to 900 seconds.');
  assert.equal(settings.heartbeatIntervalSeconds, undefined);
});

test('every number inside its limits is saved exactly as typed', () => {
  for (const key of AGENT_POLICY_KEYS.filter((entry) => fieldKind(entry) === 'number')) {
    const { min, max } = limitsOf(key);
    assert.ok(unitOf(key), `${key} has a unit`);
    assert.ok(min < max, `${key} has a range`);
    for (const value of [min, max]) assert.equal(sanitizePolicySettings({ [key]: String(value) })[key], value);
  }
});

test('an emptied box, a decimal and an emptied time are each said', () => {
  const { problems } = checkDraft({ idleThresholdSeconds: '', maxSpanMinutes: '2.5', workdayStart: '' });
  assert.equal(problems.idleThresholdSeconds, 'Enter a number.');
  assert.equal(problems.maxSpanMinutes, 'Enter a whole number.');
  assert.equal(problems.workdayStart, 'Enter a time.');
});

test('the built-in defaults pass their own check', () => {
  assert.deepEqual(checkDraft(draftOf(DEFAULT_AGENT_POLICY)), { problems: {}, settings: DEFAULT_AGENT_POLICY });
});

test('a pair is judged against what is inherited, and the message lands on the one set here', () => {
  // The default extended idle is 15 minutes.
  const idle = checkDraft({ idleThresholdSeconds: '1200' });
  assert.equal(idle.problems.idleThresholdSeconds, 'Must be shorter than “Extended idle after”, which is 15 min.');
  assert.equal(idle.problems.extendedIdleThresholdSeconds, undefined);
  assert.deepEqual(checkDraft({ idleThresholdSeconds: '1200', extendedIdleThresholdSeconds: '2400' }).problems, {});
  assert.deepEqual(checkDraft({ idleThresholdSeconds: '1200' }, { ...DEFAULT_AGENT_POLICY, extendedIdleThresholdSeconds: 3000 }).problems, {});
});

test('each pair that makes no sense together is caught', () => {
  assert.ok(checkDraft({ extendedIdleThresholdSeconds: '300' }).problems.extendedIdleThresholdSeconds);
  assert.ok(checkDraft({ workdayEnd: '08:00' }).problems.workdayEnd);
  assert.ok(checkDraft({ lunchBreakEnd: '13:00' }).problems.lunchBreakEnd);
  assert.ok(checkDraft({ idleLockSeconds: '120', idleLockWarningSeconds: '120' }).problems.idleLockWarningSeconds);
  assert.ok(checkDraft({ heartbeatIntervalSeconds: '600' }).problems.heartbeatIntervalSeconds);
  assert.deepEqual(checkDraft({ heartbeatIntervalSeconds: '180' }).problems, {}, 'equal is allowed');
});

test('lunch times are left alone while the break is off', () => {
  assert.deepEqual(checkDraft({ lunchBreakEnabled: false, lunchBreakEnd: '12:00' }).problems, {});
});

test('a value that is wrong by itself is not also judged as a pair', () => {
  const { problems } = checkDraft({ idleThresholdSeconds: '5', extendedIdleThresholdSeconds: '300' });
  assert.deepEqual(Object.keys(problems), ['idleThresholdSeconds']);
});

test('too many sites is said, not cut short', () => {
  const sites = Array.from({ length: 503 }, (_, index) => `site${index}.com`);
  assert.equal(checkDraft({ blockedDomains: sites }).problems.blockedDomains, 'At most 500 sites. Remove 3.');
  assert.deepEqual(checkDraft({ blockedDomains: ['', 'https://www.example.com/page'] }), { problems: {}, settings: { blockedDomains: ['example.com'] } });
});

test('switching everything off or clearing a list is still a choice that is saved', () => {
  assert.deepEqual(checkDraft({ autoUpdateEnabled: false, blockedDomains: [] }).settings, { autoUpdateEnabled: false, blockedDomains: [] });
});

test('values read as words', () => {
  assert.equal(humanSeconds(5400), '1 h 30 min');
  assert.equal(humanSeconds(45), '45 s');
  assert.equal(valueText('extendedIdleThresholdSeconds', 900), '15 min');
  assert.equal(valueText('offlineGraceMinutes', 720), '12 h');
  assert.equal(valueText('offlineGraceMinutes', 0), 'Not allowed');
  assert.equal(valueText('reauthAfterLockSeconds', 0), 'At every unlock');
  assert.equal(valueText('rawActivityRetentionDays', 90), '90 days');
  assert.equal(valueText('blockedDomains', ['a.com']), '1 site');
  assert.equal(valueText('notificationMode', 'TRAY_ONLY'), 'Tray only, no popup');
  assert.equal(valueText('websiteBlockingEnabled', false), 'Off');
});

test('a scope’s own policy is found, and two for one scope are reported', () => {
  const policies = [
    { id: 'a', scopeKind: 'COMPANY', scopeId: null, scopeLabel: 'Company' },
    { id: 'b', scopeKind: 'DEPARTMENT', scopeId: 'acc', scopeLabel: 'Accounts' },
    { id: 'c', scopeKind: 'DEPARTMENT', scopeId: 'acc', scopeLabel: 'Accounts' },
    { id: 'd', scopeKind: 'USER', scopeId: 'acc', scopeLabel: 'A person whose id is the same' },
  ];
  assert.equal(policyFor(policies, { scopeKind: 'COMPANY', scopeId: 'ignored' }).id, 'a');
  assert.equal(policyFor(policies, { scopeKind: 'USER', scopeId: 'acc' }).id, 'd');
  assert.equal(policyFor(policies, { scopeKind: 'DEVICE', scopeId: 'acc' }), null);
  assert.deepEqual(doubledScopes(policies), [{ label: 'Accounts', count: 2 }]);
});

test('a policy’s settings are counted as the agents read them', () => {
  assert.deepEqual(settingsSet({ settings: { workdayStart: 'nine', lockOnSignOut: false, unknown: 1 } }), ['lockOnSignOut']);
});
