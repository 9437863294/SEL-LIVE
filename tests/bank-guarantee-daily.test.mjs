// The Bank Guarantee daily job on the server's own clock (UTC), where a day in India starts the evening before.
process.env.TZ = 'UTC';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';

const { runBankGuaranteeDaily } = await import('../src/lib/bank-guarantee-daily-server.ts');
const { GET } = await import('../src/app/api/bank-guarantee/reminders/route.ts');
const india = (day, time = '12:00:00') => new Date(`${day}T${time}+05:30`);
/** 02:00 in India on 30 December: still the 29th in UTC. */
const EARLY = new Date('2026-12-29T20:30:00Z');
let db;
beforeEach(() => {
  db = globalThis.__db = new FakeFirestore();
  globalThis.__notices = []; globalThis.__sentKeys = new Set(); globalThis.__logs = [];
  db.seed('bankGuaranteeSettings', 'org', { expiryAlertDays: [30, 7], claimAlertDays: [15], reminders: { enabled: true, tell: { userIds: ['u1'], roles: [] }, escalations: [{ waiting: 'APPROVAL', afterDays: 2, tell: { userIds: ['u2'], roles: [] } }, { waiting: 'EXTENSION', afterDays: 10, tell: { userIds: ['u2'], roles: [] } }] } });
  db.seed('bankGuarantees', 'g1', { organizationId: 'org', bankBgNumber: 'BG-1', beneficiaryName: 'Riverside', projectName: 'Line', status: 'ACTIVE', currentExpiryDate: india('2027-01-06'), currentClaimExpiryDate: india('2027-04-06'), isDeleted: false });
  db.seed('bankGuarantees', 'g2', { organizationId: 'other', bankBgNumber: 'BG-2', status: 'ACTIVE', currentExpiryDate: india('2027-01-01'), currentClaimExpiryDate: india('2027-04-01') });
  db.seed('bgRequests', 'r1', { organizationId: 'org', referenceNumber: 'BG/S/1', status: 'PENDING_APPROVAL', submittedAt: india('2026-12-27', '23:00:00'), approvalPlan: [{ id: 'a', name: 'Site', approvers: { userIds: ['u7'], roles: [] } }], approvalStageIndex: 0, requestedAmount: 5, currency: 'INR', marginType: 'FD' });
  db.seed('bgRequests', 'r2', { organizationId: 'org', referenceNumber: 'BG/S/2', status: 'APPROVED', limitReservationId: 'h1', bankLimitId: 'l1', requestedAmount: 400 });
  db.seed('bankLimits', 'l1', { sanctionedAmount: 1000, temporaryLimit: 0, utilizedAmount: 100, reservedAmount: 450, availableAmount: 450 });
  db.seed('bankLimitReservations', 'h1', { instrumentType: 'BG', status: 'ACTIVE', requestId: 'r2', bankLimitId: 'l1', amount: 400, expiryDate: india('2026-12-29') });
  db.seed('bankLimitReservations', 'h2', { instrumentType: 'LC', status: 'ACTIVE', requestId: 'x', bankLimitId: 'l1', amount: 50, expiryDate: india('2026-12-01') });
});

test('reminds by days in India, tells who a stage waits on, and says nothing twice', async () => {
  const first = await runBankGuaranteeDaily(EARLY);
  assert.deepEqual([first.date, first.problems], ['2026-12-30', []]);
  assert.deepEqual(globalThis.__notices.map((n) => [n.title, n.userIds, n.link]), [
    ['BG BG-1 expires in 7 days', ['u1'], '/bank-guarantee/g1'],
    ['BG request BG/S/1 has waited 3 days', ['u2', 'u7'], '/bank-guarantee/r1'],
  ]);
  await runBankGuaranteeDaily(new Date(EARLY.getTime() + 3_600_000));
  assert.equal(globalThis.__notices.length, 2);
});

test('a hold on a bank limit that has run out is given back once, and only a BG one', async () => {
  const first = await runBankGuaranteeDaily(EARLY);
  assert.deepEqual(first.reservationsReleased, ['BG/S/2']);
  const limit = db.read('bankLimits', 'l1');
  assert.deepEqual([limit.reservedAmount, limit.availableAmount], [50, 850]);
  assert.deepEqual([db.read('bgRequests', 'r2').status, db.read('bgRequests', 'r2').limitReservationId], ['APPROVED', '']);
  assert.deepEqual((await runBankGuaranteeDaily(EARLY)).reservationsReleased, []);
  assert.equal(db.read('bankLimits', 'l1').reservedAmount, 50);
});

test('the route answers only the scheduler', async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await GET(new Request('http://x/'))).status, 503);
  process.env.CRON_SECRET = 's';
  assert.equal((await GET(new Request('http://x/'))).status, 401);
});
