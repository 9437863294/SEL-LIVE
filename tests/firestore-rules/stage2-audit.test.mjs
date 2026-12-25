// The application-wide audit trail (`userLogs`) is append-only for browsers, and Application Update
// Status's own collections are server-only.
import test, { after, before } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { serverTimestamp, Timestamp } from 'firebase/firestore';
import { as, rulesEnv, seed } from './helpers.mjs';

let env;
before(async () => {
  env = await rulesEnv();
  await seed(env, {
    'userLogs/old': { userId: 'u1', action: 'Add Vehicle' },
    'auditDailySummaries/2026-12-14': { day: '2026-12-14', cells: [] },
    'applicationAuditFailures/f1': { stage: 'server-write' },
    'applicationAuditSettings/config': { sensitiveFields: [] },
  });
});
after(async () => env?.cleanup());

const event = (over = {}) => ({ userId: 'u1', module: 'Vehicle Management', action: 'Add Vehicle', authUid: 'u1', timestamp: serverTimestamp(), ...over });

test('a browser adds its own event with the server time', async () => {
  await assertSucceeds(as(env, 'u1').doc('userLogs/e1').set(event()));
  // In a batch, as an import writes its records and their logs together.
  const db = as(env, 'u1');
  const { writeBatch, doc } = await import('firebase/firestore');
  const batch = writeBatch(db);
  batch.set(doc(db, 'userLogs', 'e2'), event());
  batch.set(doc(db, 'userLogs', 'e3'), event({ action: 'Import Vehicles' }));
  await assertSucceeds(batch.commit());
});

test('an event without the writer’s uid, with another uid, or back-dated is refused', async () => {
  const { authUid, ...withoutUid } = event();
  await assertFails(as(env, 'u1').doc('userLogs/n1').set(withoutUid));
  await assertFails(as(env, 'u1').doc('userLogs/n2').set(event({ authUid: 'someone-else' })));
  await assertFails(as(env, 'u1').doc('userLogs/n3').set(event({ timestamp: Timestamp.fromMillis(1_000) })));
  await assertFails(as(env, null).doc('userLogs/n4').set(event()));
});

test('nobody edits or deletes an event, their own included', async () => {
  await assertFails(as(env, 'u1').doc('userLogs/old').update({ action: 'Nothing happened' }));
  await assertFails(as(env, 'u1').doc('userLogs/old').delete());
  await assertFails(as(env, 'u1').doc('userLogs/old').set(event()));
});

test('reads stay open to signed-in users, as before', async () => {
  await assertSucceeds(as(env, 'u1').doc('userLogs/old').get());
  await assertSucceeds(as(env, 'u2').collection('userLogs').get());
  await assertFails(as(env, null).collection('userLogs').get());
});

test('summaries, failures and settings are server-only', async () => {
  for (const path of ['auditDailySummaries/2026-12-14', 'applicationAuditFailures/f1', 'applicationAuditSettings/config', 'serverMonitoringHourly/h1', 'serverMonitoringDaily/d1', 'serverMonitoringCheckpoints/c1', 'serverMonitoringResources/r1', 'serverMonitoringSettings/main', 'serverMonitoringAppHourly/a1', 'serverMonitoringAppDaily/a1', 'serverMonitoringErrors/e1', 'serverMonitoringSearches/s1', 'serverMonitoringAlerts/a1', 'serverMonitoringIncidents/i1', 'serverMonitoringSecurity/s1', 'serverMonitoringCopies/c1', 'serverMonitoringPreferences/p1']) {
    await assertFails(as(env, 'u1').doc(path).get());
    await assertFails(as(env, 'u1').doc(path).set({ x: 1 }));
  }
});
